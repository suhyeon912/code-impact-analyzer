#!/usr/bin/env node
/**
 * 프런트엔드 분석 사이드카.
 * 문서 04-extraction-rules.md 4.6 의 규칙을 구현한다.
 *
 * 타입 체커를 쓰지 않는다. 파일 2,000개 규모에서 체커를 돌리면 분 단위로 느려지는데,
 * 필요한 정보(어느 모듈의 무엇을 부르는가)는 import 문만으로 충분히 얻을 수 있다.
 */
'use strict';

const path = require('path');
const { Project, SyntaxKind, ScriptKind } = require('ts-morph');

const EXCLUDED_DIRS = new Set([
  '.git', '.claude', '.idea', '.gradle', 'node_modules',
  'build', 'target', 'out', 'dist', 'bin', 'coverage', '.next', '.cache',
]);

const HTTP_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options']);
const MAX_FOLD_DEPTH = 4;

// ── 진입점 ────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.project) {
    process.stderr.write('사용법: node index.js --project <프로젝트 루트> [--pretty]\n');
    process.exit(2);
  }
  const root = path.resolve(args.project);
  const started = Date.now();

  const analyzer = new FrontendAnalyzer(root);
  const result = analyzer.run();
  result.stats.elapsedMs = Date.now() - started;

  process.stdout.write(JSON.stringify(result, null, args.pretty ? 2 : 0));
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const name = argv[i].slice(2);
    if (name === 'pretty') out.pretty = true;
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[name] = argv[++i];
    else out[name] = true;
  }
  return out;
}

/** 정적 자원 확장자. 이런 요청은 백엔드 endpoint 가 아니다. */
const STATIC_EXTENSIONS = /\.(json|txt|csv|xml|html?|md|ya?ml|svg|png|jpe?g|gif|pdf|xlsx?)$/i;

/**
 * 호출 대상을 분류한다. FE→BE 매칭률의 분모를 정하는 데 쓴다.
 *
 * <p>정적 JSON 을 불러오는 호출이나 외부 도메인 호출을 분모에 넣으면
 * 매칭 실패로 집계되어 지표가 실제보다 나쁘게 나온다.
 * 실측: 저장소 B 의 FE 호출 1,095건 중 223건이 정적 JSON, 9건이 외부 URL 이었다.
 */
function classify(urlPath) {
  // `axios.get('')` 같은 빈 URL. 화면 틀만 잡아 둔 더미 저장소에서 나온다 (저장소 B 7건). 백엔드 호출이 아니다.
  if (urlPath.trim() === '') return 'EMPTY';
  if (/^https?:/i.test(urlPath) || urlPath.startsWith('//')) return 'EXTERNAL';
  if (STATIC_EXTENSIONS.test(urlPath.split('?')[0])) return 'STATIC';
  return 'API';
}

/**
 * {@code new X()} 또는 {@code 조건 ? new Dummy() : new X()} 에서 클래스 이름들을 뽑는다.
 * 실측: 저장소 B 의 리포지토리 235개는 실행 모드에 따라 더미와 실제 클래스 중 하나를 내보낸다.
 */
/** observer(() => ...) / memo(...) / forwardRef(...) 를 벗겨 안쪽 함수를 꺼낸다. */
function unwrapHoc(expr) {
  let current = expr;
  for (let depth = 0; current && depth < 4; depth++) {
    if (current.getKind() !== SyntaxKind.CallExpression) return current;
    const callee = current.getExpression().getText();
    if (!/^(observer|memo|forwardRef|React\.memo|React\.forwardRef|withRouter)$/.test(callee)) return current;
    current = current.getArguments()[0];
  }
  return current;
}

function newExpressionClasses(init) {
  if (!init) return [];
  while (init.getKind() === SyntaxKind.ParenthesizedExpression || init.getKind() === SyntaxKind.AsExpression) {
    init = init.getExpression();
  }
  if (init.getKind() === SyntaxKind.NewExpression) {
    const expr = init.getExpression();
    return expr.getKind() === SyntaxKind.Identifier ? [expr.getText()] : [];
  }
  if (init.getKind() === SyntaxKind.ConditionalExpression) {
    return [...newExpressionClasses(init.getWhenTrue()), ...newExpressionClasses(init.getWhenFalse())];
  }
  return [];
}

// ── 분석기 ────────────────────────────────────────────────────────────

class FrontendAnalyzer {
  constructor(root) {
    this.root = root;
    this.nodes = new Map();
    this.edges = new Map();
    this.apiCalls = [];
    this.stats = {
      files: 0, functions: 0, components: 0, screens: 0,
      importEdges: 0, callEdges: 0, renderEdges: 0,
      apiCallsFound: 0, apiCallsStatic: 0, apiCallsExternal: 0, apiCallsEmpty: 0,
      urlLiteral: 0, urlTemplate: 0, urlFolded: 0, urlIndexed: 0, urlUnknown: 0,
    };
    /** 파일별 import 색인: relPath -> Map(localName -> {module, imported}) */
    this.importIndex = new Map();
    /** 파일별 내보낸 이름 -> 선언 노드 */
    this.exportIndex = new Map();
    /** "파일::이름" → lazy(() => import('...')) 가 가리키는 모듈 */
    this.lazyIndex = new Map();
    /** axios.create() 를 내보내는 모듈: "relPath::exportName" */
    this.axiosExports = new Set();
    /** 모듈 → default export 된 인스턴스의 클래스명 */
    /** "relPath::exportName" → 그 export 가 가리키는 클래스명 */
    this.instanceExportClass = new Map();
  }

  run() {
    this.loadAliases();
    const project = new Project({
      useInMemoryFileSystem: false,
      skipAddingFilesFromTsConfig: true,
      skipFileDependencyResolution: true,
      compilerOptions: {
        allowJs: true,
        checkJs: false,
        jsx: 4,            // react-jsx
        target: 99,        // ESNext
        skipLibCheck: true,
      },
    });

    // glob 대신 직접 순회한다. fast-glob 의 음수 패턴이 cwd 를 기준으로 해석돼서
    // 실행 위치에 따라 결과가 0개가 되는 일이 있었다. 사이드카는 Java 쪽에서
    // 임의의 cwd 로 실행되므로 실행 위치에 의존하면 안 된다.
    for (const file of this.findSourceFiles()) {
      try {
        project.addSourceFileAtPath(file);
      } catch (e) {
        process.stderr.write(`파싱 실패: ${file} (${e.message})\n`);
      }
    }

    const files = project.getSourceFiles();
    this.stats.files = files.length;

    // 상수 폴딩이 다른 파일을 들여다봐야 하므로 경로 → SourceFile 색인을 만들어 둔다.
    this.sources = new Map();
    for (const file of files) this.sources.set(this.rel(file), file);

    // 1차: 선언과 import 색인
    for (const file of files) this.collectDeclarations(file);
    // 2차: 참조와 API 호출
    for (const file of files) this.collectReferences(file);
    // 3차: 라우터
    for (const file of files) this.collectRoutes(file);

    return {
      stats: this.stats,
      nodes: [...this.nodes.values()],
      edges: [...this.edges.values()],
      apiCalls: this.apiCalls,
    };
  }

  isExcluded(absPath) {
    const rel = path.relative(this.root, absPath);
    return rel.split(/[\\/]/).some((seg) => EXCLUDED_DIRS.has(seg));
  }

  /** 대상 확장자 파일을 직접 수집한다. 제외 디렉터리는 아예 내려가지 않는다. */
  findSourceFiles() {
    const fs = require('fs');
    const out = [];
    const stack = [this.root];
    while (stack.length > 0) {
      const dir = stack.pop();
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!EXCLUDED_DIRS.has(entry.name)) stack.push(full);
        } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) {
          out.push(full);
        }
      }
    }
    return out.sort();
  }

  rel(file) {
    return path.relative(this.root, file.getFilePath()).replace(/\\/g, '/');
  }

  // ── 1차: 선언 ──────────────────────────────────────────────────────

  collectDeclarations(file) {
    const relPath = this.rel(file);
    this.addNode({
      key: `file:${relPath}`, type: 'FILE', name: path.basename(relPath),
      qualifiedName: relPath, filePath: relPath, metadata: {},
    });

    const imports = new Map();
    for (const decl of file.getImportDeclarations()) {
      const moduleSpecifier = decl.getModuleSpecifierValue();
      const target = this.resolveModule(relPath, moduleSpecifier);
      const def = decl.getDefaultImport();
      if (def) imports.set(def.getText(), { module: target, imported: 'default' });
      for (const named of decl.getNamedImports()) {
        imports.set(named.getAliasNode()?.getText() ?? named.getName(),
          { module: target, imported: named.getName() });
      }
      const ns = decl.getNamespaceImport();
      if (ns) imports.set(ns.getText(), { module: target, imported: '*' });

      if (target) {
        this.addEdge(`file:${relPath}`, `file:${target}`, 'IMPORTS', 1.0, {});
        this.stats.importEdges++;
      }
    }
    this.importIndex.set(relPath, imports);

    // const Page = lazy(() => import('src/pages/Page')) 를 기록한다 (12주차 보완).
    // 라우트가 지연 로딩 컴포넌트를 element 로 쓰면, 이 연결 없이는 화면이 실제 컴포넌트에 닿지 않는다.
    for (const stmt of file.getVariableStatements()) {
      for (const decl of stmt.getDeclarations()) {
        const init = decl.getInitializer();
        if (!init || init.getKind() !== SyntaxKind.CallExpression) continue;
        if (!/^(React\.)?lazy$/.test(init.getExpression().getText())) continue;
        const m = /import\(\s*['"`]([^'"`]+)['"`]\s*\)/.exec(init.getText());
        const target = m && this.resolveModule(relPath, m[1]);
        if (target) this.lazyIndex.set(`${relPath}::${decl.getName()}`, target);
      }
    }

    // axios.create() 결과를 내보내는 모듈을 기록한다.
    // 공용 HTTP 클라이언트를 한 파일에서 만들어 전역에서 import 하는 구성이 표준적이라,
    // 파일 안만 보면 호출을 거의 다 놓친다 (실측: 저장소 B 1,125건 중 4건만 잡혔다).
    for (const stmt of file.getVariableStatements()) {
      for (const decl of stmt.getDeclarations()) {
        const init = decl.getInitializer();
        if (!init) continue;
        if (!/\baxios\s*\.\s*create\s*\(/.test(init.getText())) continue;
        this.axiosExports.add(`${relPath}::${decl.getName()}`);
        if (stmt.isExported()) this.axiosExports.add(`${relPath}::default`);
      }
    }

    const exports = new Map();
    for (const decl of this.topLevelFunctions(file)) {
      const name = decl.name;
      const isComponent = this.looksLikeComponent(decl, relPath);
      const key = `${isComponent ? 'component' : 'function'}:${relPath}::${name}`;

      this.addNode({
        key,
        type: isComponent ? 'COMPONENT' : 'FUNCTION',
        name,
        qualifiedName: `${relPath}::${name}`,
        filePath: relPath,
        startLine: decl.node.getStartLineNumber(),
        endLine: decl.node.getEndLineNumber(),
        metadata: { exported: decl.exported },
      });
      this.addEdge(`file:${relPath}`, key, 'CONTAINS', 1.0, {});
      if (isComponent) this.stats.components++;
      else this.stats.functions++;

      exports.set(name, key);
      if (decl.exported && decl.isDefault) exports.set('default', key);
    }
    this.exportIndex.set(relPath, exports);
    this.recordDefaultExportClass(file, relPath);
  }

  /**
   * {@code const repo = new Repository(); export default repo;} 사슬을 기록한다.
   * 소비 측에서 {@code import repo from '...'} 후 {@code repo.method()} 를 부를 때
   * 어느 클래스의 메서드인지 알아내려면 이 연결이 필요하다.
   */
  recordDefaultExportClass(file, relPath) {
    // 1) 이 파일에서 만든 인스턴스 → 클래스명
    const instanceOf = new Map();
    for (const stmt of file.getVariableStatements()) {
      for (const decl of stmt.getDeclarations()) {
        const classes = newExpressionClasses(decl.getInitializer());
        if (classes.length === 0) continue;
        instanceOf.set(decl.getName(), classes);
        // export const repo = new X()
        if (stmt.isExported()) {
          this.instanceExportClass.set(`${relPath}::${decl.getName()}`, classes);
        }
      }
    }

    // 2) export { repo }
    for (const decl of file.getExportDeclarations()) {
      for (const spec of decl.getNamedExports()) {
        const local = spec.getNameNode().getText();
        const exported = spec.getAliasNode()?.getText() ?? local;
        const className = instanceOf.get(local);
        if (className) this.instanceExportClass.set(`${relPath}::${exported}`, className);
      }
    }

    // 3) export default repo / export default new X()
    for (const assignment of file.getExportAssignments()) {
      if (assignment.isExportEquals()) continue;
      const expr = assignment.getExpression();
      let className = null;
      if (expr.getKind() === SyntaxKind.Identifier) {
        className = instanceOf.get(expr.getText());
      } else if (expr.getKind() === SyntaxKind.NewExpression
              && expr.getExpression().getKind() === SyntaxKind.Identifier) {
        className = [expr.getExpression().getText()];
      }
      if (className) this.instanceExportClass.set(`${relPath}::default`, className);
    }
  }

  /** 최상위 함수 선언과 화살표 함수 변수를 하나의 형태로 모은다. */
  topLevelFunctions(file) {
    const out = [];
    for (const fn of file.getFunctions()) {
      const name = fn.getName() ?? (fn.isDefaultExport() ? 'default' : null);
      if (!name) continue;
      out.push({ name, node: fn, body: fn, exported: fn.isExported(), isDefault: fn.isDefaultExport() });
    }
    for (const stmt of file.getVariableStatements()) {
      for (const decl of stmt.getDeclarations()) {
        // observer(() => ...), memo(...), forwardRef(...) 로 감싼 컴포넌트도 함수로 본다 (12주차 보완)
        const init = unwrapHoc(decl.getInitializer());
        if (!init) continue;
        const kind = init.getKind();
        if (kind !== SyntaxKind.ArrowFunction && kind !== SyntaxKind.FunctionExpression) continue;
        out.push({
          name: decl.getName(), node: decl, body: init,
          exported: stmt.isExported(), isDefault: false,
        });
      }
    }

    // export default (props) => {...} / export default observer(() => {...}) — 이름이 없으므로 "default"
    for (const assignment of file.getExportAssignments()) {
      if (assignment.isExportEquals()) continue;
      const body = unwrapHoc(assignment.getExpression());
      if (!body) continue;
      const kind = body.getKind();
      if (kind !== SyntaxKind.ArrowFunction && kind !== SyntaxKind.FunctionExpression) continue;
      out.push({ name: 'default', node: assignment, body, exported: true, isDefault: true });
    }

    // export const Repository = { list: async () => {...} } 형태.
    // repository / store 를 객체로 묶는 구성이 흔한데, 이를 빠뜨리면
    // 컴포넌트에서 API 함수로 가는 연결이 끊긴다.
    for (const stmt of file.getVariableStatements()) {
      for (const decl of stmt.getDeclarations()) {
        let init = decl.getInitializer();
        if (!init) continue;
        if (init.getKind() === SyntaxKind.AsExpression) init = init.getExpression();
        if (init.getKind() !== SyntaxKind.ObjectLiteralExpression) continue;

        for (const prop of init.getProperties()) {
          const kind = prop.getKind();
          let body = null;
          let name = null;
          if (kind === SyntaxKind.PropertyAssignment) {
            const value = prop.getInitializer();
            if (!value) continue;
            const valueKind = value.getKind();
            if (valueKind !== SyntaxKind.ArrowFunction && valueKind !== SyntaxKind.FunctionExpression) continue;
            body = value;
            name = prop.getName();
          } else if (kind === SyntaxKind.MethodDeclaration) {
            body = prop;
            name = prop.getName();
          }
          if (!body || !name) continue;
          out.push({
            name: `${decl.getName()}.${name}`, node: prop, body,
            exported: stmt.isExported(), isDefault: false,
          });
        }
      }
    }

    // class Repository { async list() {...} } 형태.
    // 실측: 저장소 B 는 repository 235개를 클래스로 작성하고 인스턴스를 default export 한다.
    for (const cls of file.getClasses()) {
      const className = cls.getName();
      if (!className) continue;
      for (const method of cls.getMethods()) {
        out.push({
          name: `${className}.${method.getName()}`, node: method, body: method,
          exported: cls.isExported(), isDefault: false,
        });
      }
    }
    return out;
  }

  /** PascalCase 이름 + JSX 반환이면 컴포넌트로 본다. */
  looksLikeComponent(decl, relPath) {
    const name = decl.name;
    if (!name || (name !== 'default' && !/^[A-Z]/.test(name))) return false;
    if (!/\.(tsx|jsx)$/.test(relPath)) return false;
    const body = decl.body;
    return body.getDescendantsOfKind(SyntaxKind.JsxElement).length > 0
        || body.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement).length > 0
        || body.getDescendantsOfKind(SyntaxKind.JsxFragment).length > 0;
  }

  /**
   * import 문을 프로젝트 내 파일 경로로 바꾼다. 외부 패키지는 null.
   *
   * <p>상대 경로뿐 아니라 번들러 alias 도 처리한다. Vite 프로젝트는 `@components/Button`
   * 같은 alias 를 흔히 쓰는데, 이를 놓치면 컴포넌트 간 연결이 통째로 끊긴다.
   */
  resolveModule(fromRelPath, specifier) {
    let resolved;
    if (specifier.startsWith('.')) {
      resolved = path.resolve(path.dirname(path.join(this.root, fromRelPath)), specifier);
    } else {
      resolved = this.resolveAlias(specifier);
      if (!resolved) return null;
    }
    const candidates = [
      resolved, `${resolved}.ts`, `${resolved}.tsx`, `${resolved}.js`, `${resolved}.jsx`,
      path.join(resolved, 'index.ts'), path.join(resolved, 'index.tsx'),
      path.join(resolved, 'index.js'), path.join(resolved, 'index.jsx'),
    ];
    for (const candidate of candidates) {
      const rel = path.relative(this.root, candidate).replace(/\\/g, '/');
      if (this.nodes.has(`file:${rel}`) || this.importIndex.has(rel)) return rel;
    }
    // 아직 선언 수집이 끝나지 않은 파일일 수 있으므로 확장자 추정으로 되돌린다.
    for (const candidate of candidates.slice(1)) {
      if (require('fs').existsSync(candidate)) {
        return path.relative(this.root, candidate).replace(/\\/g, '/');
      }
    }
    return null;
  }

  /** alias 로 시작하는 import 를 절대 경로로 바꾼다. */
  resolveAlias(specifier) {
    for (const [prefix, target] of this.aliases) {
      if (specifier === prefix) return target;
      if (specifier.startsWith(prefix + '/')) {
        return path.join(target, specifier.slice(prefix.length + 1));
      }
    }

    // 모노레포 workspace 패키지. `@safety/core/api/WorkQueries` 처럼
    // 패키지 이름으로 다른 패키지의 소스를 가져오는 구성이 흔하다.
    // 이를 놓치면 화면(apps/web)과 API 함수(packages/core)가 이어지지 않는다.
    for (const [name, dir] of this.workspacePackages) {
      if (specifier !== name && !specifier.startsWith(name + '/')) continue;
      const rest = specifier === name ? '' : specifier.slice(name.length + 1);
      for (const base of [path.join(dir, rest), path.join(dir, 'src', rest)]) {
        const candidate = rest === '' ? path.join(base, 'index') : base;
        if (this.existsAsModule(candidate)) return candidate;
      }
    }
    // alias 설정을 못 읽었을 때의 보완책: src 루트 아래에 같은 경로가 있는지 본다.
    for (const srcRoot of this.srcRoots) {
      const candidate = path.join(srcRoot, specifier);
      if (this.existsAsModule(candidate)) return candidate;
    }
    return null;
  }

  existsAsModule(base) {
    const fs = require('fs');
    for (const suffix of ['', '.ts', '.tsx', '.js', '.jsx',
      '/index.ts', '/index.tsx', '/index.js', '/index.jsx']) {
      if (fs.existsSync(base + suffix)) return true;
    }
    return false;
  }

  /**
   * tsconfig/jsconfig 의 paths 와 vite.config 의 alias 를 읽는다.
   * 둘 다 없으면 src 루트 기반 보완책으로 넘어간다.
   */
  loadAliases() {
    const fs = require('fs');
    this.aliases = [];
    this.srcRoots = [];
    /** workspace 패키지 이름 → 디렉터리 */
    this.workspacePackages = [];

    const walk = (dir, depth) => {
      if (depth > 4) return;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (EXCLUDED_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.name === 'src') this.srcRoots.push(full);
        else walk(full, depth + 1);
      }
      for (const name of ['tsconfig.json', 'jsconfig.json']) {
        const file = path.join(dir, name);
        if (fs.existsSync(file)) this.readTsconfigPaths(file);
      }
      for (const name of ['vite.config.ts', 'vite.config.js', 'vite.config.mjs']) {
        const file = path.join(dir, name);
        if (fs.existsSync(file)) this.readViteAliases(file);
      }
      const pkg = path.join(dir, 'package.json');
      if (fs.existsSync(pkg)) {
        try {
          const name = JSON.parse(fs.readFileSync(pkg, 'utf8')).name;
          if (name) this.workspacePackages.push([name, dir]);
        } catch { /* 무시 */ }
      }
    };
    walk(this.root, 0);
    // 긴 prefix 가 먼저 매칭되도록 정렬한다 (@src 보다 @src/api 가 우선).
    this.aliases.sort((a, b) => b[0].length - a[0].length);
    this.workspacePackages.sort((a, b) => b[0].length - a[0].length);
  }

  readTsconfigPaths(file) {
    const fs = require('fs');
    try {
      // 주석이 섞인 tsconfig 가 흔하므로 제거 후 파싱한다.
      const raw = fs.readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1')
        .replace(/,(\s*[}\]])/g, '$1');
      const json = JSON.parse(raw);
      const options = json.compilerOptions ?? {};
      if (!options.paths) return;
      const baseUrl = path.resolve(path.dirname(file), options.baseUrl ?? '.');
      for (const [pattern, targets] of Object.entries(options.paths)) {
        if (!Array.isArray(targets) || targets.length === 0) continue;
        const prefix = pattern.replace(/\/\*$/, '');
        const target = path.resolve(baseUrl, targets[0].replace(/\/\*$/, ''));
        this.aliases.push([prefix, target]);
      }
    } catch { /* 설정을 못 읽으면 보완책으로 넘어간다 */ }
  }

  /** `"@components": path.resolve(__dirname, "./src/components")` 형태를 정규식으로 읽는다. */
  readViteAliases(file) {
    const fs = require('fs');
    try {
      const text = fs.readFileSync(file, 'utf8');
      const dir = path.dirname(file);
      const pattern = /["'`]([^"'`]+)["'`]\s*:\s*path\.(?:resolve|join)\(\s*(?:__dirname|process\.cwd\(\))\s*,\s*["'`]([^"'`]+)["'`]\s*\)/g;
      let m;
      while ((m = pattern.exec(text)) !== null) {
        this.aliases.push([m[1], path.resolve(dir, m[2])]);
      }
      // find: /^src(.+)/ 형태의 정규식 alias 는 접두어만 뽑아 쓴다.
      const regexPattern = /find:\s*\/\^([A-Za-z@_-]+)\(\.\+\)\/[^,]*,\s*replacement:\s*path\.join\(\s*(?:__dirname|process\.cwd\(\))\s*,\s*["'`]([^"'`$]*)/g;
      while ((m = regexPattern.exec(text)) !== null) {
        const target = path.resolve(dir, m[2].replace(/\/$/, ''));
        this.aliases.push([m[1], target]);
      }
    } catch { /* 무시 */ }
  }

  // ── 2차: 참조와 API 호출 ──────────────────────────────────────────

  /**
   * 파일 안의 모든 호출을 훑고, 각 호출을 감싸는 가장 가까운 선언에 귀속시킨다.
   *
   * <p>최상위 함수만 훑으면 안 된다. 객체 리터럴의 메서드나 store 정의 안에서
   * API 를 호출하는 구성이 흔한데, 그 경우 호출이 통째로 누락된다
   * (실측: 저장소 B 의 axios 호출 1,125건 중 8건만 잡혔다).
   * 어느 선언에도 속하지 않는 최상위 호출은 파일 노드에 귀속시킨다.
   */
  collectReferences(file) {
    const relPath = this.rel(file);
    const imports = this.importIndex.get(relPath) ?? new Map();
    const axiosInstances = this.findAxiosInstances(file, imports);
    const owners = this.declarationPositions(file, relPath);
    const instances = this.localInstances(file, relPath, imports);

    for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const fromKey = this.enclosingKey(call, owners, relPath);

      const api = this.asApiCall(call, axiosInstances, imports, relPath);
      if (api) {
        this.apiCalls.push({ fromKey, ...api });
        if (api.kind === 'STATIC') this.stats.apiCallsStatic++;
        else if (api.kind === 'EXTERNAL') this.stats.apiCallsExternal++;
        else if (api.kind === 'EMPTY') this.stats.apiCallsEmpty++;
        else this.stats.apiCallsFound++;
        continue;
      }
      this.linkCall(call, fromKey, relPath, imports, instances);
    }

    // 컴포넌트를 값으로 넘기는 참조 (12주차 보완): menu({ component: Page }), <Route Component={Page} />, wrap(Page)
    // 화면 등록 함수에 컴포넌트를 넘기는 구성이면 JSX 태그가 없어 이 연결이 없으면 화면이 페이지에 닿지 않는다.
    for (const id of file.getDescendantsOfKind(SyntaxKind.Identifier)) {
      const name = id.getText();
      if (!/^[A-Z]/.test(name)) continue;
      const parent = id.getParent();
      const pk = parent.getKind();
      const asValue = (pk === SyntaxKind.PropertyAssignment && parent.getInitializer() === id)
        || pk === SyntaxKind.ShorthandPropertyAssignment
        || pk === SyntaxKind.JsxExpression
        || (pk === SyntaxKind.CallExpression && parent.getArguments().includes(id));
      if (!asValue) continue;
      const fromKey = this.enclosingKey(id, owners, relPath);
      if (fromKey.startsWith('file:')) continue;
      const target = this.resolveComponent(name, relPath, imports);
      if (!target || target === fromKey || !target.startsWith('component:')) continue;
      this.addEdge(fromKey, target, 'CALLS', 0.9, { file: relPath, line: id.getStartLineNumber(), method: 'component-reference' });
    }

    // new Store() 로 인스턴스를 만든 함수 → 그 클래스의 메서드 전부 (12주차 보완, 과대 근사).
    // 스토어를 Context 로 하위 섹션에 내려 주면 하위의 store.search() 는 어느 클래스인지 알 수 없다.
    // 인스턴스를 만든 화면 컴포넌트가 그 메서드를 쓴다고 보고, 한 메서드당 confidence 를 낮춰 잇는다.
    for (const expr of file.getDescendantsOfKind(SyntaxKind.NewExpression)) {
      const id = expr.getExpression();
      if (id.getKind() !== SyntaxKind.Identifier) continue;
      const fromKey = this.enclosingKey(expr, owners, relPath);
      if (fromKey.startsWith('file:')) continue;
      const imported = imports.get(id.getText());
      const module = imported && imported.module ? imported.module : relPath;
      const className = imported && imported.imported !== 'default' && imported.imported !== '*' ? imported.imported : id.getText();
      const methods = [...(this.exportIndex.get(module)?.entries() ?? [])]
        .filter(([name]) => name.startsWith(className + '.'));
      for (const [, target] of methods) {
        if (target === fromKey) continue;
        this.addEdge(fromKey, target, 'CALLS', 0.5, { file: relPath, line: expr.getStartLineNumber(), method: 'instantiation' });
        this.stats.instantiationEdges = (this.stats.instantiationEdges ?? 0) + 1;
      }
    }

    // 컴포넌트가 JSX 로 그리는 자식 컴포넌트 (12주차 보완). 화면 → 페이지 → 섹션 → 스토어 호출로 이어지게 한다.
    // 관계는 CALLS 로 둔다: 부모가 자식을 실행하는 것과 같고, 역방향 전파 규칙도 같다.
    for (const jsx of [
      ...file.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
      ...file.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ]) {
      const tag = jsx.getTagNameNode().getText();
      if (!/^[A-Z]/.test(tag)) continue;
      const fromKey = this.enclosingKey(jsx, owners, relPath);
      if (fromKey.startsWith('file:')) continue;
      const target = this.resolveComponent(tag, relPath, imports);
      if (!target || target === fromKey) continue;
      this.addEdge(fromKey, target, 'CALLS', 0.9, { file: relPath, line: jsx.getStartLineNumber(), method: 'jsx' });
      this.stats.jsxEdges = (this.stats.jsxEdges ?? 0) + 1;
    }
  }

  /** 우리가 노드를 만든 선언들의 시작 위치 → 노드 키. */
  declarationPositions(file, relPath) {
    const map = new Map();
    for (const decl of this.topLevelFunctions(file)) {
      const isComponent = this.looksLikeComponent(decl, relPath);
      const key = `${isComponent ? 'component' : 'function'}:${relPath}::${decl.name}`;
      map.set(decl.body.getStart(), key);
      map.set(decl.node.getStart(), key);
    }
    return map;
  }

  enclosingKey(node, owners, relPath) {
    let current = node.getParent();
    while (current) {
      const key = owners.get(current.getStart());
      if (key) return key;
      current = current.getParent();
    }
    return `file:${relPath}`;
  }

  /** axios.create() 결과를 담은 식별자를 찾는다. api.get(...) 같은 래퍼를 잡기 위함이다. */
  findAxiosInstances(file, imports) {
    const relPath = this.rel(file);
    const names = new Set(['axios']);

    // axios 를 다른 이름으로 default import 한 경우
    for (const [local, info] of imports) {
      if (info.module === null && /axios/i.test(local)) names.add(local);
    }
    // 같은 파일에서 만든 인스턴스
    for (const stmt of file.getVariableStatements()) {
      for (const decl of stmt.getDeclarations()) {
        const init = decl.getInitializer();
        if (!init) continue;
        if (/\baxios\s*\.\s*create\s*\(/.test(init.getText())) names.add(decl.getName());
      }
    }
    // 다른 모듈이 만들어 내보낸 인스턴스를 import 한 경우.
    // 이름 관례로 추측하지 않고 실제 axios.create() 선언을 추적한다.
    // 관례로 추측하면 fields.get(), cookies.get() 같은 비 HTTP 호출을 오탐한다.
    for (const [local, info] of imports) {
      if (!info.module) continue;
      if (this.axiosExports.has(`${info.module}::${info.imported}`)
          || this.axiosExports.has(`${info.module}::${local}`)) {
        names.add(local);
      }
    }
    return names;
  }

  /** CallExpression 이 HTTP 호출이면 {httpMethod, path, urlConfidence, ...} 를 돌려준다. */
  asApiCall(call, axiosInstances, imports, relPath) {
    const callee = call.getExpression();
    const args = call.getArguments();
    const line = call.getStartLineNumber();

    // fetch(url, { method })
    if (callee.getKind() === SyntaxKind.Identifier && callee.getText() === 'fetch') {
      const url = this.resolveUrl(args[0], imports, relPath);
      const method = this.methodFromOptions(args[1]) ?? 'GET';
      return this.apiCall(method, url, relPath, line);
    }

    if (callee.getKind() !== SyntaxKind.PropertyAccessExpression) {
      // axios({ url, method })
      if (callee.getKind() === SyntaxKind.Identifier && axiosInstances.has(callee.getText())) {
        const options = args[0];
        const url = this.resolveUrl(this.propertyValue(options, 'url'), imports, relPath);
        const method = this.methodFromOptions(options) ?? 'GET';
        return this.apiCall(method, url, relPath, line);
      }
      return null;
    }

    // axios.post(url, data) / api.get(url)
    const property = callee.getName();
    const object = callee.getExpression().getText();
    if (!HTTP_METHODS.has(property)) return null;
    if (!axiosInstances.has(object)) return null;

    const url = this.resolveUrl(args[0], imports, relPath);
    return this.apiCall(property.toUpperCase(), url, relPath, line);
  }

  apiCall(httpMethod, url, relPath, line) {
    if (url.kind === 'UNKNOWN') {
      this.stats.urlUnknown++;
      const key = `unknown:${relPath}:${line}:dynamic-endpoint`;
      this.addNode({
        key, type: 'UNKNOWN', name: 'endpoint', qualifiedName: null,
        filePath: relPath, startLine: line, endLine: line,
        metadata: { reason: 'dynamic-endpoint', expression: url.text },
      });
      return null;
    }
    return {
      httpMethod, path: url.value, urlConfidence: url.confidence,
      resolution: url.kind, kind: classify(url.value),
      filePath: relPath, line,
    };
  }

  /** {@code method: 'post'} 를 읽는다. */
  methodFromOptions(options) {
    const value = this.propertyValue(options, 'method');
    if (!value) return null;
    if (value.getKind() === SyntaxKind.StringLiteral) return value.getLiteralValue().toUpperCase();
    return null;
  }

  propertyValue(objectLiteral, name) {
    if (!objectLiteral || objectLiteral.getKind() !== SyntaxKind.ObjectLiteralExpression) return null;
    for (const prop of objectLiteral.getProperties()) {
      if (prop.getKind() !== SyntaxKind.PropertyAssignment) continue;
      if (prop.getName() !== name) continue;
      return prop.getInitializer();
    }
    return null;
  }

  // ── URL 해석 ──────────────────────────────────────────────────────

  /** 문서 4.6 의 URL 인자 해석 표를 구현한다. */
  resolveUrl(arg, imports, relPath) {
    if (!arg) return { kind: 'UNKNOWN', text: '(없음)' };

    switch (arg.getKind()) {
      case SyntaxKind.StringLiteral:
        this.stats.urlLiteral++;
        return { kind: 'LITERAL', value: arg.getLiteralValue(), confidence: 0.95 };

      case SyntaxKind.NoSubstitutionTemplateLiteral:
        this.stats.urlLiteral++;
        return { kind: 'LITERAL', value: arg.getLiteralValue(), confidence: 0.95 };

      case SyntaxKind.TemplateExpression: {
        this.stats.urlTemplate++;
        // `/api/member/${id}` → /api/member/{}
        let text = arg.getText().slice(1, -1);
        text = text.replace(/\$\{[^}]*}/g, '{}');
        return { kind: 'TEMPLATE', value: text, confidence: 0.9 };
      }

      case SyntaxKind.PropertyAccessExpression:
      case SyntaxKind.ElementAccessExpression: {
        const folded = this.foldConstant(arg, imports, relPath, 0);
        if (folded !== null) {
          this.stats.urlFolded++;
          return { kind: 'CONSTANT', value: folded, confidence: 0.7 };
        }
        return { kind: 'UNKNOWN', text: arg.getText() };
      }

      case SyntaxKind.BinaryExpression: {
        const joined = this.foldConcat(arg, imports, relPath);
        if (joined !== null) {
          this.stats.urlFolded++;
          return { kind: 'CONCAT', value: joined, confidence: 0.7 };
        }
        return { kind: 'UNKNOWN', text: arg.getText() };
      }

      default:
        return { kind: 'UNKNOWN', text: arg.getText() };
    }
  }

  /** 문자열끼리의 + 연결. 변수 부분은 와일드카드로 둔다. */
  foldConcat(expr, imports, relPath) {
    const parts = [];
    const walk = (node) => {
      if (node.getKind() === SyntaxKind.BinaryExpression
          && node.getOperatorToken().getText() === '+') {
        walk(node.getLeft());
        walk(node.getRight());
        return;
      }
      if (node.getKind() === SyntaxKind.StringLiteral) { parts.push(node.getLiteralValue()); return; }
      const folded = this.foldConstant(node, imports, relPath, 0);
      parts.push(folded !== null ? folded : '{}');
    };
    walk(expr);
    const joined = parts.join('');
    return joined.includes('/') ? joined : null;
  }

  /**
   * API.MEMBER.UPDATE 같은 상수 참조를 문자열로 푼다.
   * 같은 파일의 const 와 import 로 가져온 const 를 모두 따라간다.
   */
  foldConstant(expr, imports, relPath, depth) {
    if (depth > MAX_FOLD_DEPTH) return null;

    const chain = this.accessChain(expr);
    if (!chain) return null;
    const [rootName, ...keys] = chain;

    let objectLiteral = this.findLocalObjectLiteral(relPath, rootName);
    if (!objectLiteral) {
      const imported = imports.get(rootName);
      if (imported && imported.module) {
        const name = imported.imported === 'default' ? rootName : imported.imported;
        objectLiteral = this.findLocalObjectLiteral(imported.module, name);
      }
    }
    if (!objectLiteral) return null;

    if (keys.length === 0) return null;
    let current = objectLiteral;
    for (const key of keys) {
      if (!current || current.getKind() !== SyntaxKind.ObjectLiteralExpression) return null;
      const next = this.propertyValue(current, key);
      if (!next) return null;
      if (next.getKind() === SyntaxKind.StringLiteral) {
        return keys[keys.length - 1] === key ? next.getLiteralValue() : null;
      }
      current = next;
    }
    return null;
  }

  /** a.b.c 또는 a['b'].c 를 ['a','b','c'] 로 편다. 동적 키가 있으면 null. */
  accessChain(expr) {
    const parts = [];
    let node = expr;
    while (true) {
      if (node.getKind() === SyntaxKind.PropertyAccessExpression) {
        parts.unshift(node.getName());
        node = node.getExpression();
      } else if (node.getKind() === SyntaxKind.ElementAccessExpression) {
        const arg = node.getArgumentExpression();
        if (!arg || arg.getKind() !== SyntaxKind.StringLiteral) {
          this.stats.urlIndexed++;
          return null;   // API[type] 처럼 동적 키는 해석하지 않는다
        }
        parts.unshift(arg.getLiteralValue());
        node = node.getExpression();
      } else if (node.getKind() === SyntaxKind.Identifier) {
        parts.unshift(node.getText());
        return parts;
      } else {
        return null;
      }
    }
  }

  findLocalObjectLiteral(relPath, name) {
    const source = this.sources.get(relPath);
    if (!source) return null;
    for (const stmt of source.getVariableStatements()) {
      for (const decl of stmt.getDeclarations()) {
        if (decl.getName() !== name) continue;
        let init = decl.getInitializer();
        if (!init) return null;
        // as const 를 벗긴다
        if (init.getKind() === SyntaxKind.AsExpression) init = init.getExpression();
        return init.getKind() === SyntaxKind.ObjectLiteralExpression ? init : null;
      }
    }
    return null;
  }

  // ── 함수 호출 연결 ────────────────────────────────────────────────

  linkCall(call, fromKey, relPath, imports, localInstances = new Map()) {
    const callee = call.getExpression();
    let name = null;
    let moduleRel = relPath;
    let candidates = null;   // 이름 후보가 여럿일 때 (인스턴스의 클래스가 조건에 따라 갈리는 경우)

    if (callee.getKind() === SyntaxKind.Identifier) {
      name = callee.getText();
      const imported = imports.get(name);
      if (imported && imported.module) {
        moduleRel = imported.module;
        name = imported.imported === 'default' ? name : imported.imported;
      }
    } else if (callee.getKind() === SyntaxKind.PropertyAccessExpression
               && callee.getExpression().getKind() === SyntaxKind.ThisKeyword) {
      // 클래스 메서드 안의 this.other() → 같은 클래스의 other (12주차 보완)
      const owner = fromKey.split('::')[1] ?? '';
      if (!owner.includes('.')) return;
      name = `${owner.slice(0, owner.indexOf('.'))}.${callee.getName()}`;
    } else if (callee.getKind() === SyntaxKind.PropertyAccessExpression) {
      const object = callee.getExpression();
      if (object.getKind() !== SyntaxKind.Identifier) return;
      const local = object.getText();
      const imported = imports.get(local);
      if (imported && imported.module) {
        moduleRel = imported.module;
        // Repo.list() 는 Repo 라는 객체의 list 프로퍼티다. 먼저 "Repo.list" 로 찾고,
        // namespace import(`import * as api`)면 "list" 로 찾는다.
        name = `${imported.imported}.${callee.getName()}`;
        if (!this.exportIndex.get(moduleRel)?.has(name)) {
          // export 된 것이 클래스 인스턴스면 클래스명으로 다시 찾는다.
          const classes = this.instanceExportClass.get(`${moduleRel}::${imported.imported}`);
          if (classes) candidates = classes.map((c) => `${c}.${callee.getName()}`);
        }
      } else if (localInstances.has(local)) {
        // const store = new Store() / useMemo(() => new Store()) 로 만든 지역 인스턴스 (12주차 보완)
        const inst = localInstances.get(local);
        moduleRel = inst.module;
        candidates = inst.classes.map((c) => `${c}.${callee.getName()}`);
      } else {
        // 같은 파일에서 선언한 객체
        name = `${local}.${callee.getName()}`;
      }
    } else {
      return;
    }

    const exports = this.exportIndex.get(moduleRel);
    const targets = (candidates ?? [name]).map((n) => exports?.get(n)).filter((t) => t && t !== fromKey);
    for (const target of targets) {
      // 후보가 여럿이면 실제로 어느 쪽인지는 실행 시점에 정해지므로 confidence 를 나눈다
      this.addEdge(fromKey, target, 'CALLS', 0.9 / targets.length,
        { file: relPath, line: call.getStartLineNumber(), method: candidates ? 'instance' : 'import-index' });
      this.stats.callEdges++;
    }
  }

  /**
   * 파일 안에서 클래스 인스턴스를 담은 변수 → { module, classes }.
   * {@code const store = useMemo(() => new Store(), [])} 처럼 훅으로 감싼 경우도 잡는다.
   * 실측: 저장소 B 의 화면 컴포넌트는 MobX 스토어를 이렇게 만들고 스토어가 리포지토리를 부른다.
   */
  localInstances(file, relPath, imports) {
    const map = new Map();
    for (const decl of file.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      let init = decl.getInitializer();
      if (!init) continue;
      if (init.getKind() === SyntaxKind.CallExpression && /^(React\.)?use(Memo|State|Ref)$/.test(init.getExpression().getText())) {
        const arg = init.getArguments()[0];
        if (!arg) continue;
        init = arg.getKind() === SyntaxKind.ArrowFunction ? arg.getBody() : arg;
      }
      const classes = newExpressionClasses(init);
      if (classes.length === 0) continue;
      // 클래스가 import 한 것이면 그 모듈, 아니면 이 파일
      const imported = imports.get(classes[0]);
      const module = imported && imported.module ? imported.module : relPath;
      const names = classes.map((c) => {
        const imp = imports.get(c);
        return imp && imp.imported !== 'default' && imp.imported !== '*' ? imp.imported : c;
      });
      const nameNode = decl.getNameNode();
      if (nameNode.getKind() === SyntaxKind.Identifier) map.set(decl.getName(), { module, classes: names });
      // const [store] = useState(() => new Store())
      else if (nameNode.getKind() === SyntaxKind.ArrayBindingPattern) {
        const first = nameNode.getElements()[0];
        if (first && first.getKind() === SyntaxKind.BindingElement) map.set(first.getName(), { module, classes: names });
      }
    }
    return map;
  }

  // ── 3차: 라우터 ───────────────────────────────────────────────────

  /**
   * 라우트 정의에서 SCREEN 노드를 만든다. 두 가지 표기를 모두 지원한다.
   *
   * <pre>
   *   &lt;Route path="/member" element={&lt;MemberMng/&gt;} /&gt;        JSX 표기
   *   { path: "/member", element: &lt;MemberMng/&gt; }              createBrowserRouter 표기
   * </pre>
   *
   * 실측: 저장소 A 와 저장소 B 모두 객체 표기를 쓴다. JSX 표기만 찾으면 SCREEN 이 0개가 된다.
   */
  collectRoutes(file) {
    this.collectJsxRoutes(file);
    this.collectObjectRoutes(file);
  }

  /**
   * {@code { path: "...", element: <X/> }} 형태.
   * {@code path} 만 있고 {@code element}/{@code Component} 가 없는 객체는 메뉴 정의이므로 제외한다.
   */
  collectObjectRoutes(file) {
    const relPath = this.rel(file);
    const imports = this.importIndex.get(relPath) ?? new Map();

    for (const literal of file.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)) {
      const pathValue = this.propertyValue(literal, 'path');
      if (!pathValue || pathValue.getKind() !== SyntaxKind.StringLiteral) continue;

      const element = this.propertyValue(literal, 'element')
                   ?? this.propertyValue(literal, 'Component')
                   ?? this.propertyValue(literal, 'component');
      if (!element) continue;   // 메뉴 정의와 구분하는 기준

      const routePath = pathValue.getLiteralValue();
      const screenKey = this.addScreen(routePath, relPath, literal.getStartLineNumber());

      // element 자체가 <CoworkMng /> 인 경우가 대부분이다.
      // getDescendantsOfKind 는 자기 자신을 포함하지 않으므로 따로 넣어 줘야 한다.
      const jsxNodes = [
        ...element.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
        ...element.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
      ];
      if (element.getKind() === SyntaxKind.JsxSelfClosingElement
          || element.getKind() === SyntaxKind.JsxOpeningElement) {
        jsxNodes.unshift(element);
      }
      if (element.getKind() === SyntaxKind.JsxElement) {
        jsxNodes.unshift(element.getOpeningElement());
      }

      // <Loader path="pages/member/MemberMng" /> 처럼 화면 파일 경로를 문자열로 넘기는 지연 로더 (12주차 보완)
      for (const jsx of jsxNodes) {
        const target = this.componentFromPathAttributes(jsx, relPath);
        if (!target) continue;
        this.addEdge(screenKey, target, 'RENDERS', 1.0, { file: relPath, method: 'path-attribute' });
        this.stats.renderEdges++;
      }

      const names = jsxNodes.map((jsx) => jsx.getTagNameNode().getText());
      if (element.getKind() === SyntaxKind.Identifier) names.push(element.getText());

      for (const name of new Set(names.filter((n) => /^[A-Z]/.test(n)))) {
        const target = this.resolveComponent(name, relPath, imports);
        if (!target) continue;
        this.addEdge(screenKey, target, 'RENDERS', 1.0, { file: relPath });
        this.stats.renderEdges++;
      }
    }
  }

  addScreen(routePath, relPath, line) {
    const normalized = routePath.startsWith('/') ? routePath : '/' + routePath;
    const screenKey = `screen:${normalized}`;
    if (!this.nodes.has(screenKey)) this.stats.screens++;
    this.addNode({
      key: screenKey, type: 'SCREEN', name: normalized, qualifiedName: normalized,
      filePath: relPath, startLine: line, metadata: {},
    });
    return screenKey;
  }

  collectJsxRoutes(file) {
    const relPath = this.rel(file);
    const imports = this.importIndex.get(relPath) ?? new Map();
    const elements = [
      ...file.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
      ...file.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ];

    for (const element of elements) {
      if (element.getTagNameNode().getText() !== 'Route') continue;
      const routePath = this.jsxAttributeString(element, 'path');
      if (routePath === null) continue;

      const screenKey = this.addScreen(routePath, relPath, element.getStartLineNumber());
      for (const componentName of this.jsxElementComponents(element)) {
        const target = this.resolveComponent(componentName, relPath, imports);
        if (!target) continue;
        this.addEdge(screenKey, target, 'RENDERS', 1.0, { file: relPath });
        this.stats.renderEdges++;
      }
    }
  }

  /** JSX 문자열 속성 중 모듈 경로로 풀리는 것이 있으면 그 모듈의 default 컴포넌트. */
  componentFromPathAttributes(jsx, relPath) {
    for (const attribute of jsx.getAttributes()) {
      if (attribute.getKind() !== SyntaxKind.JsxAttribute) continue;
      const init = attribute.getInitializer();
      if (!init || init.getKind() !== SyntaxKind.StringLiteral) continue;
      const value = init.getLiteralValue();
      if (!/^[\w@./-]+$/.test(value) || !value.includes('/')) continue;
      for (const spec of [value, `src/${value.replace(/^\/?(src\/)?/, '')}`]) {
        const module = spec.startsWith('.') ? null : this.resolveAlias(spec) && this.resolveModule(relPath, spec);
        const target = module && this.exportIndex.get(module)?.get('default');
        if (target) return target;
      }
    }
    return null;
  }

  jsxAttributeString(element, attributeName) {
    for (const attribute of element.getAttributes()) {
      if (attribute.getKind() !== SyntaxKind.JsxAttribute) continue;
      if (attribute.getNameNode().getText() !== attributeName) continue;
      const init = attribute.getInitializer();
      if (!init) return null;
      if (init.getKind() === SyntaxKind.StringLiteral) return init.getLiteralValue();
      return null;
    }
    return null;
  }

  /** element={<MemberMng/>} 또는 component={MemberMng} 에서 컴포넌트 이름을 뽑는다. */
  jsxElementComponents(element) {
    const names = [];
    for (const attribute of element.getAttributes()) {
      if (attribute.getKind() !== SyntaxKind.JsxAttribute) continue;
      const attributeName = attribute.getNameNode().getText();
      if (attributeName !== 'element' && attributeName !== 'component') continue;
      const init = attribute.getInitializer();
      if (!init) continue;
      for (const jsx of [
        ...init.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
        ...init.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
      ]) {
        names.push(jsx.getTagNameNode().getText());
      }
      for (const id of init.getDescendantsOfKind(SyntaxKind.Identifier)) {
        names.push(id.getText());
      }
    }
    return [...new Set(names)].filter((n) => /^[A-Z]/.test(n));
  }

  resolveComponent(name, relPath, imports) {
    const local = this.exportIndex.get(relPath)?.get(name);
    if (local) return local;
    const lazyLocal = this.lazyIndex.get(`${relPath}::${name}`);
    if (lazyLocal) return this.exportIndex.get(lazyLocal)?.get('default') ?? null;
    const imported = imports.get(name);
    if (!imported || !imported.module) return null;
    const lazyImported = this.lazyIndex.get(`${imported.module}::${imported.imported}`);
    if (lazyImported) return this.exportIndex.get(lazyImported)?.get('default') ?? null;
    const exportName = imported.imported === 'default' ? 'default' : imported.imported;
    return this.exportIndex.get(imported.module)?.get(exportName)
        ?? this.exportIndex.get(imported.module)?.get(name)
        ?? null;
  }

  // ── 그래프 조립 ───────────────────────────────────────────────────

  addNode(node) {
    if (!this.nodes.has(node.key)) this.nodes.set(node.key, node);
  }

  addEdge(source, target, relation, confidence, evidence) {
    const key = `${source} ${target} ${relation}`;
    const existing = this.edges.get(key);
    if (existing && existing.confidence >= confidence) return;
    this.edges.set(key, { source, target, relation, confidence, evidence });
  }
}

main();
