# 04. 언어별 추출 규칙

각 규칙은 `AST 노드 → 생성할 그래프 요소 → confidence` 형태로 정의한다.
confidence 근거는 [06-impact-algorithm.md](06-impact-algorithm.md) 의 엣지 가중치 표와 일치한다.

---

## 4.1 Java — 구조 추출 (JavaParser)

| AST 노드 | 조건 | 생성 |
|---|---|---|
| `CompilationUnit` | — | FILE 노드 |
| `ClassOrInterfaceDeclaration` | — | CLASS 노드. qualifiedName = package.Name |
| `MethodDeclaration` | — | METHOD 노드. key = FQCN#name/arity |
| `implementedTypes` | — | `IMPLEMENTS` 엣지 (impl → interface) |
| `extendedTypes` | — | `EXTENDS` 엣지 |
| `ImportDeclaration` | 프로젝트 내부 패키지 | `IMPORTS` 엣지 (file → file) |

메서드 키는 파라미터 타입 대신 인자 개수를 쓴다. 근거는
[05-graph-model.md](05-graph-model.md) 5.3 참조. 전체 시그니처는 `metadata.signature` 에 보존한다.

### 스테레오타입 판정

| 어노테이션 | 노드 서브타입 |
|---|---|
| `@RestController`, `@Controller` | CONTROLLER |
| `@Service` | SERVICE |
| `@Repository`, `@Mapper` | MAPPER |
| `@Component`, `@Configuration` | COMPONENT |
| 패키지명에 mapper/dao 포함 + interface | MAPPER (fallback) |

---

## 4.2 Java — 타입 해석 (핵심 난제)

`memberService.updateMember(member)` 에서 호출 대상 METHOD 노드를 특정하는 절차.

```text
MethodCallExpr
├─ scope   : Expression?
├─ name    : SimpleName
└─ arguments
```

### 해석 순서

**1순위 — JavaSymbolSolver**

```java
CombinedTypeSolver solver = new CombinedTypeSolver(
    new ReflectionTypeSolver(false),          // JDK
    new JavaParserTypeSolver(srcMainJava),    // 프로젝트 소스
    new JavaParserTypeSolver(srcTestJava)
);
// 의존 라이브러리 jar 는 해석하지 않는다. 외부 라이브러리 호출은 그래프 대상이 아니다.
ResolvedMethodDeclaration r = methodCallExpr.resolve();
String targetKey = r.getQualifiedSignature();
```

성공 시 confidence 1.0.

**2순위 — 필드 테이블 휴리스틱** (resolve 예외 시)

scope 가 `NameExpr` 인 경우:

| scope 형태 | 타입 결정 방법 |
|---|---|
| 필드명과 일치 | 같은 클래스의 `FieldDeclaration` 선언 타입 |
| 생성자 파라미터명과 일치 | 생성자 파라미터 타입 (생성자 주입) |
| `@RequiredArgsConstructor` + final 필드 | 필드 선언 타입 |
| 지역 변수명과 일치 | 가장 가까운 `VariableDeclarator` 타입 |
| this 또는 scope 없음 | 현재 클래스 (없으면 상위 클래스 순회) |

타입명은 import 문으로 FQCN 으로 확장한다. 확장 실패 시 같은 패키지로 가정한다.
confidence 0.85.

**3순위 — 해결 실패**

`UnresolvedRef` 로 기록하고 UNKNOWN 노드를 생성한다. 통계로 집계하여 논문의 한계점에 보고한다.

### Interface → Impl 결정

Spring 은 인터페이스 주입이 일반적이다. 해석 결과가 인터페이스 메서드이면 구현체로 재분배한다.

```text
implIndex : Map<InterfaceFQCN, List<ImplFQCN>>   // IMPLEMENTS 엣지의 역인덱스

구현체 0개 → 인터페이스 노드 그대로 사용, confidence 유지
구현체 1개 → 구현체 메서드로 대체, confidence 1.0
구현체 N개 → N개 모두에 엣지 생성, 각 confidence = 1/N
```

`@Primary` 가 붙은 구현체가 있으면 그것만 1.0 으로 하고 나머지는 0.1 로 낮춘다.
`@Primary` 가 둘 이상이면 무효로 보고 균등 분배한다.

### 인터페이스 엣지는 지우지 않는다

호출 대상을 구현체로 "대체" 하면 인터페이스 선언 자체의 변경이 전파되지 않는다.
두 경로를 모두 만든다.

| 엣지 | 방향 | 무엇을 잡는가 |
|---|---|---|
| `CALLS` (원래) | 호출자 → 인터페이스 메서드 | 인터페이스 시그니처가 바뀌면 호출자가 영향받는다 |
| `CALLS` (복제) | 호출자 → 구현체 메서드 | 구현체 로직이 바뀌면 호출자가 영향받는다 |
| `IMPLEMENTS` (메서드 수준) | 구현체 메서드 → 인터페이스 메서드 | 인터페이스가 바뀌면 구현체가 영향받는다 |

메서드 수준 `IMPLEMENTS` 는 이름 + 인자 개수가 일치할 때 생성한다.
클래스 수준 `IMPLEMENTS` 만으로는 메서드끼리 이어지지 않아 전파가 끊긴다.

> 실측 사례 (저장소 A): `DataCryptoService#encrypt` 는 인터페이스를 통해
> `AesEcbCryptor` 와 `AesGcmCryptor` 두 구현체를 부른다. 어느 쪽이 주입되는지
> 정적으로 알 수 없으므로 각각 `0.95 × 1/2 = 0.47` 로 연결된다.
> 암호화 방식 변경 시 양쪽 다 확인 대상이라는 뜻이며, 실제로 맞는 판단이다.

---

## 4.2.1 Lombok 보정 (실측으로 확인된 최대 변수)

Lombok 은 어노테이션 프로세서라서 **소스 AST 에 getter/setter/log 가 존재하지 않는다.**
보정하지 않으면 `vo.getNm()`, `log.info(...)` 같은 호출이 전부 미해결로 잡혀
호출 그래프가 사실상 무너진다.

실측(저장소 B, Java 1,874개 파일): **1,099개 파일(59%)이 Lombok 을 사용**한다.
보정 전 해석 성공률 43.4% → 보정 후 96.4%.

### 합성하는 멤버

| 어노테이션 | 합성 대상 |
|---|---|
| `@Getter` (클래스 또는 필드) | 필드마다 `getX/0`. primitive `boolean` 은 `isX/0` |
| `@Setter` (클래스 또는 필드) | `final` 이 아닌 필드마다 `setX/1` |
| `@Data` | `@Getter` + `@Setter` + `equals/1`, `hashCode/0`, `toString/0` |
| `@Value` | `@Getter` + `equals`/`hashCode`/`toString` (불변이므로 setter 없음) |
| `@EqualsAndHashCode` | `equals/1`, `hashCode/0` |
| `@ToString` | `toString/0` |
| `@Builder`, `@SuperBuilder` | 정적 `builder/0` |
| `@Slf4j` 계열 | 필드 `log` : `org.slf4j.Logger` (선언 테이블에만 추가) |

합성 노드는 `metadata.synthetic = "lombok"`, `metadata.accessor = true` 로 표시한다.
직접 작성한 동명 메서드가 있으면 그쪽이 우선한다.

`@Slf4j` 를 필드로만 처리하고 메서드를 만들지 않는 이유는 `Logger` 가 외부 타입이기 때문이다.
필드 타입만 알면 `log.info(...)` 가 외부 호출로 정확히 분류된다.

### accessor 노드가 그래프를 오염시키지 않는가

합성 accessor 는 13,841개로 METHOD 노드의 76% 를 차지한다.
그러나 영향 전파에서는 fan-in 페널티가 이들을 자동으로 걸러낸다.
`getCmpnyNo` 의 fan-in 은 380 이므로 페널티가 `30/380 = 0.079` 가 되어
전파 신뢰도가 임계값 아래로 떨어진다([06-impact-algorithm.md](06-impact-algorithm.md) 6.4).

즉 accessor 를 별도로 제외하는 규칙을 두지 않아도 된다.
이는 fan-in 페널티 설계가 의도대로 동작한다는 실증이기도 하다.

---

## 4.2.2 그 밖에 실측으로 드러난 규칙

| 항목 | 규칙 | 근거 |
|---|---|---|
| enum · record | `ClassOrInterfaceDeclaration` 만 순회하면 enum 이 통째로 빠진다. `TypeDeclaration` 으로 순회한다 | 저장소 B 에 enum 31개. `EnumType.CONSTANT.method()` 호출 878건이 전부 미해결이었다 |
| `EnumType.CONSTANT.method()` | scope 가 `FieldAccessExpr(NameExpr(T), C)` 이면 대상 타입은 `T` 자신 | 상동 |
| 명시적 import | 단일 타입 import 가 있으면 **그 FQCN 만** 후보로 쓴다. 같은 패키지 후보를 덧붙이지 않는다 | JLS 6.4.1. 같은 단순명의 외부 클래스(`external.vo.UserVo`)를 프로젝트 클래스로 오인해 664건이 실패했다 |
| Object · Enum 상속 메서드 | `equals`, `hashCode`, `toString`, `name`, `ordinal`, `values`, `valueOf` 등은 JDK 호출로 분류 | 65건 |
| 상속 메서드 | 대상 타입에 메서드가 없으면 `EXTENDS` 체인을 최대 10단계 거슬러 올라간다 | 209건 해결 |
| 외부 판정의 안전장치 | 후보 중 프로젝트 클래스가 하나라도 있었다면 외부로 분류하지 않는다 | 상속 체인까지 뒤지고도 못 찾은 실패를 외부로 감추지 않기 위함 |

---

## 4.3 Spring — Endpoint 추출

| AST 노드 | 생성 |
|---|---|
| 클래스 `@RequestMapping("/api/member")` | 클래스 prefix |
| 메서드 `@PostMapping("/update")` | API 노드 `POST /api/member/update` |
| 메서드 `@RequestMapping(value="/x", method=POST)` | 동일 |
| API 노드 → 핸들러 메서드 | `HANDLES` 엣지, confidence 1.0 |

### 경로 정규화 규칙

1. 클래스 prefix + 메서드 path 결합, 중복 슬래시 제거
2. 후행 슬래시 제거 (`/api/member/` → `/api/member`)
3. 경로 변수를 와일드카드로 치환: `/member/{id}` → `/member/{}`
4. 메서드는 대문자 (POST)
5. `@GetMapping` 등 축약형은 대응 메서드로 전개
6. value, path 속성 모두 지원. 배열이면 각각 별도 API 노드

`@PathVariable` 이름은 매칭에 사용하지 않는다. FE 는 다른 이름을 쓰기 때문이다.

정규화는 `EndpointPath` 클래스 하나에 모아 두었다. W4 의 TS 분석기도 같은 클래스를 기준으로
삼아야 FE 와 BE 의 문자열이 맞는다.

### 경로를 문자열로 확정하지 못하는 경우

`@PostMapping(Api.MEMBER_UPDATE)` 처럼 상수를 참조하면 해석하지 않고 버린다.
원칙 7번(억지로 추측하지 않는다)에 따른 것이며, 건수는 통계로 보고한다.

> 실측: 저장소 A 200개, 저장소 B 949개 endpoint 중 **경로 미확정 0건**.
> 두 저장소 모두 문자열 리터럴만 사용했다. 상수 참조 대응은 필요해지면 추가한다.

### 같은 경로를 여러 핸들러가 선언하는 경우

```text
POST /v1/cmn/utl/uploadMultiFile
   ├ [서비스 1] FileUtilController#uploadFile/6
   └ [서비스 2] FileUtilController#uploadFile/6
```

저장소 B 에서 실제로 발견됐다. 공통 유틸 컨트롤러를 두 마이크로서비스에 복사해 두어
9개 경로가 겹친다. 어느 서비스가 실제로 처리하는지는 게이트웨이 라우팅 설정에 달려 있어
소스만으로는 알 수 없다.

> **규칙**: 한 API 노드에 핸들러가 N개 붙으면 각 `HANDLES` 엣지의 confidence 를 `1/N` 로 낮추고,
> 노드에 `metadata.ambiguousHandlers = N` 을 기록한다.

이를 확정으로 두면 4.7 의 FE-BE 연결이 두 서비스 모두에 붙어 오탐이 된다.
확정할 수 없는 것은 확정하지 않는다.

---

## 4.4 MyBatis — Mapper Interface ↔ XML

### XML 파싱

| XML 노드 | 생성 |
|---|---|
| `<mapper namespace="com.x.MemberMapper">` | 파일-네임스페이스 바인딩 |
| `<select>`, `<insert>`, `<update>`, `<delete>` | SQL 노드. key = namespace + "." + id |
| `<sql id="commonCols">` | SQL 조각 (노드 아님, include 해석용) |

### 연결 규칙

```text
MAPPER 노드 FQCN == XML namespace
  AND
METHOD 노드 이름 == statement id
  → EXECUTES 엣지 (method → sql), confidence 1.0
```

namespace 가 일치하는 인터페이스가 없으면 XML 만으로 SQL 노드를 만들고 orphan 으로 표시한다.
반대로 XML 이 없는 Mapper 메서드는 어노테이션 방식인지 확인하고, 아니면 UNKNOWN 으로 둔다.

어노테이션 SQL(`@Select("SELECT ...")`)도 지원한다. 문자열 리터럴을 그대로 SQL 파서에 넘긴다.

---

## 4.5 SQL → Table 추출

MyBatis XML 은 그대로는 유효한 SQL 이 아니다. 전처리 후 파싱한다.

### 전처리 순서 (순서 중요)

```text
1.  <include refid="X"/>   → <sql id="X"> 본문으로 치환 (재귀, 최대 5단계)
                             refid 에 점이 있으면 타 namespace 조회
2.  <where> 본문 </where>   → " WHERE 1=1 " + 본문
3.  <set> 본문 </set>       → " SET " + 본문, 후행 콤마 제거
4.  <trim prefix=".."> ..   → prefix + 본문 (prefixOverrides 는 제거)
5.  <foreach> 본문 </foreach> → " (?) "
6.  <if> <choose> <when> <otherwise> → 태그만 제거하고 본문 유지
7.  <bind name=".." value=".."/>     → 제거
8.  #{...}   → ?
9.  ${...}   → __DYN__      (식별자 자리 표시)
10. CDATA 해제, 주석 제거
```

6번의 조건 무시는 의도적이다. 어떤 분기가 실행될지 정적으로 알 수 없으므로
**모든 분기의 테이블을 합집합으로 취한다.** Recall 을 우선하는 선택이며,
이로 인한 오탐은 confidence 로 낮추지 않는다 — 테이블 접근 자체는 코드에 실제로 존재하기 때문이다.

### 파싱

```java
Statement stmt = CCJSqlParserUtil.parse(preprocessed);
List<String> tables = new TablesNamesFinder().getTableList(stmt);
```

| Statement 타입 | 엣지 |
|---|---|
| Select | `READS` (sql → table) |
| Insert, Update, Delete, Merge | `WRITES` |
| 서브쿼리 내부 테이블 | `READS` (DML 문 안이어도 읽기) |

confidence 1.0.

### Fallback

파싱 예외 발생 시 정규식으로 후퇴한다.

```text
(?i)\b(?:FROM|JOIN|INTO|UPDATE)\s+([A-Za-z_][A-Za-z0-9_$#]*)
```

- alias 는 다음 토큰이 예약어가 아니면 제거
- confidence 0.6, evidence.method = "regex-fallback" 기록
- `__DYN__` 이 테이블 위치에 오면 UNKNOWN 테이블 노드 생성

### 처리하지 않는 것

WITH 절의 CTE 이름은 실제 테이블이 아니므로 결과에서 차집합으로 제거한다.
저장 프로시저 호출은 UNKNOWN 으로 둔다.

### 구현상 반드시 지켜야 할 두 가지

**1. 정규식이 아니라 DOM 을 순회한다.**
`<if>` 안에 `<foreach>` 가 들어가는 중첩을 정규식으로 다루면 반드시 깨진다.
전처리 1~7단계는 DOM 순회로, 8~10단계(파라미터 치환·주석 제거)만 문자열로 처리한다.

**2. `<sql>` 조각은 프로젝트 단위로 색인한다.**
파일 단위 조각 맵만 만들면 다른 파일의 공통 조각을 참조하는 `include` 가 전부 실패한다.

> 실측: 저장소 A 는 공통 조각을 `_Common_SQL.xml`(namespace `서비스 2`)에 모아 두고
> 나머지 21개 파일에서 `<include refid="common.DELCHK"/>` 로 참조한다.
> 파일 단위 색인일 때 **333건 전부 실패**했고, 조각이 빠진 SQL 이 깨져
> 파싱 성공률이 55.9% 에 그쳤다. 전역 색인으로 바꾸자 include 실패 0건,
> 파싱 성공률 92.6% 가 됐다.

해석 순서: 같은 파일의 `id` → 전역 `namespace.id` → `현재namespace.id` → 전역에서 유일한 bare `id`.

### 실측 결과 (문서 4.9 목표 대비)

| 지표 | 목표 | 저장소 A | 저장소 B |
|---|---|---|---|
| Mapper 메서드 ↔ XML 연결률 | 98% | **98.2%** | 98.0% |
| SQL 테이블 추출 성공률 (정규식 제외) | 90% | **92.6%** | **94.7%** |
| include 해결 | — | 333 / 실패 0 | 406 / 실패 0 |
| 추출 테이블 | — | 58개 | 152개 |

**연결률 분모 주의**: `@Repository` 는 MyBatis 가 아닌 JDBC · JPA 구현체에도 붙는다.
스테레오타입만 보고 세면 `JpaAccessLogRepository` 같은 클래스가 분모에 들어가
연결률이 92.8% 로 왜곡됐다. **대응하는 XML namespace 가 존재하는 클래스만** 분모에 넣는다.

### 남은 실패 유형

정규식으로 후퇴한 SQL 은 `metadata.parseError` 에 JSqlParser 예외 메시지를 남긴다.
추측하지 않고 근거를 모으기 위한 것이며, 논문의 한계점 절에 문법별 분포로 보고한다.
현재 확인된 유형은 MySQL 전용 함수(`IFNULL`, `DATE_FORMAT('%H:%i:%s')`) 위주다.

---

## 4.6 TypeScript / React (ts-morph)

### 노드 추출

| AST 노드 | 조건 | 생성 |
|---|---|---|
| `SourceFile` | .ts, .tsx | FILE 노드 |
| `FunctionDeclaration`, 화살표 함수 변수 | — | FUNCTION 노드 |
| 위 중 JSX 반환 + PascalCase | — | COMPONENT 노드 |
| `<Route path="/member" element={<MemberMng/>}/>` | react-router | SCREEN 노드 + `RENDERS` 엣지 |
| `ImportDeclaration` | 상대 경로 | `IMPORTS` 엣지 |
| `CallExpression` | 함수 → 함수 | `CALLS` 엣지 |

SCREEN 노드가 원본 기획서 23.5 의 "기능 단위 매핑" 에 대한 답이다.
라우터 경로는 코드에서 자동 추출 가능한 유일한 기능 경계이며,
`/member` 같은 경로는 사람이 읽기에도 회원관리로 해석 가능하다.

### API 호출 추출

대상 패턴:

```text
axios.post(url, data)          axios.get / put / delete / patch
axios({ url, method })         axiosInstance.post(...)
api.post(...)                  (axios.create() 결과에 바인딩된 식별자)
fetch(url, { method })
```

`axios.create()` 의 반환을 담은 변수는 심볼 추적으로 식별하여 axios 인스턴스로 취급한다.
baseURL 이 설정되어 있으면 endpoint 앞에 붙인다.

### URL 인자 해석 (난이도 상)

| 인자 형태 | 처리 | confidence |
|---|---|---|
| 문자열 리터럴 `'/api/member/update'` | 그대로 사용 | 0.95 |
| 템플릿 리터럴 (백틱) 안의 `${id}` | `{}` 로 치환 | 0.9 |
| `API.MEMBER.UPDATE` | 상수 폴딩 (아래) | 0.7 |
| `API[type].update` | 객체의 모든 키에 후보 생성, 각 1/N | 0.4 |
| `API[type][action]` | 해석 포기 | UNKNOWN |
| 함수 인자로 전달된 url | 해석 포기 | UNKNOWN |

**상수 폴딩 절차**

1. `PropertyAccessExpression` 의 최상위 식별자를 `getDefinitionNodes()` 로 추적
2. `VariableDeclaration` 의 initializer 가 `ObjectLiteralExpression` 인지 확인
3. 프로퍼티 경로를 따라 내려가 문자열 리터럴 도달 시 값 채택
4. `as const` 여부는 무관. 중첩 깊이 3단계까지 지원
5. 중간에 함수 호출이나 스프레드가 있으면 포기

```typescript
export const API = {
  MEMBER: { UPDATE: '/api/member/update' }   // 여기까지는 해석 가능
} as const;
```

### W4 실측으로 확인된 필수 대응

두 저장소의 프런트엔드 구조가 완전히 달라서, 아래를 모두 처리해야 호출을 놓치지 않는다.
하나라도 빠지면 특정 저장소에서 추출량이 한 자릿수로 떨어진다.

| 대응 | 없을 때 | 근거 |
|---|---|---|
| **번들러 alias** (`@components/Button`) | IMPORTS 1,264 → 185 | 저장소 A 는 vite alias 8종 사용 |
| **workspace 패키지** (`@safety/core/api/X`) | 화면 ↔ API 함수 연결 끊김 | 저장소 A 는 monorepo (apps/web ↔ packages/core) |
| **객체 표기 라우트** (`{ path, element }`) | SCREEN 0개 | 두 저장소 모두 `<Route>` JSX 를 쓰지 않는다 |
| **모듈 간 axios 인스턴스 추적** | API 호출 1,125 → 4 | 저장소 B 는 `axios.create()` 를 한 파일에서 만들어 전역 import |
| **모든 호출 위치 순회** | API 호출 8 → 1,095 | 최상위 함수만 훑으면 객체·클래스 안의 호출을 전부 놓친다 |
| **클래스 메서드 · 인스턴스 export** | repository 호출 연결 끊김 | 저장소 B 는 repository 235개를 클래스로 작성 |

### 12주차 보완 — 화면에서 API 까지 (TC-07)

중간 점검(TC-07)에서 저장소 B 는 화면 → 테이블 체인이 하나도 이어지지 않았다.
화면 308개를 하나씩 따라가 보니 끊긴 곳이 다섯 군데였다. 저장소 B 의 화면은
"라우트 → 지연 로더 → 메뉴 등록 함수 → 페이지 컴포넌트 → MobX 스토어 → 리포지토리 인스턴스 → axios" 순서로 이어진다.

| 끊긴 곳 | 코드 모양 | 보완 규칙 | 엣지 |
|---|---|---|---|
| 지연 로딩 라우트 | `const Page = lazy(() => import('src/x/Page'))` | lazy 변수 → import 대상 모듈의 default 컴포넌트 | RENDERS |
| 경로 문자열 로더 | `<Loader path="x/views/Page" />` | JSX 문자열 속성이 모듈 경로로 풀리면 그 모듈의 default 컴포넌트 | RENDERS |
| 이름 없는 default · HOC | `export default (props) => ...`, `observer(() => ...)` | 함수 노드로 인식 (`::default`), memo / forwardRef / observer 를 벗겨 낸다 | — |
| 컴포넌트를 값으로 넘김 | `menu({ component: Page })`, `<X Component={Page}/>` | 값 위치의 PascalCase 참조가 컴포넌트로 풀리면 연결 | CALLS 0.9 |
| 자식 컴포넌트 | `<SearchSection />` | JSX 태그 → 자식 컴포넌트 | CALLS 0.9 |
| 스토어 인스턴스 | `const store = useMemo(() => new Store())`, `store.search()` | 지역 인스턴스 변수의 메서드 호출 → 클래스 메서드 | CALLS 0.9 |
| Context 로 내려 준 스토어 | 하위 섹션의 `useContext().search()` | 인스턴스를 만든 함수 → 그 클래스의 메서드 전부 (과대 근사) | CALLS 0.5 |
| 조건부 인스턴스 | `export const repo = mode ? new Dummy() : new Repo()` | 두 클래스 모두 후보, confidence 를 후보 수로 나눈다 | CALLS 0.45 |
| 클래스 내부 호출 | `this.fetch()` | 같은 클래스의 메서드 | CALLS 0.9 |

자식 렌더링과 컴포넌트 참조는 관계를 새로 만들지 않고 `CALLS` 로 둔다.
부모가 자식을 실행하는 것과 같고, 역방향 전파 규칙도 같기 때문이다 (`evidence.method` 로 구분: `jsx`, `component-reference`, `instance`, `instantiation`).

| 지표 | 저장소 A (전 → 후) | 저장소 B (전 → 후) |
|---|---|---|
| 컴포넌트와 이어진 화면 | 43 / 43 → 43 / 43 | 206 / 308 → **298 / 308** |
| API 까지 이어진 화면 | — → 39 | 0 → **204** |
| 테이블까지 이어진 화면 | — → 39 | 0 → **164** |
| 호출자가 있는 API 호출 함수 | — → 169 / 194 | 178 / 710 → **680 / 710** |

저장소 B 에서 테이블까지 닿지 않는 화면은 대부분 백엔드가 저장소 밖인 모듈(4.7 12주차 보완의 "컨트롤러 없음")이거나
API 를 부르지 않는 화면(차트 예제, 오류 페이지 등)이다.

axios 인스턴스는 **이름 관례로 추측하지 않는다.** `api`, `client` 같은 이름을 믿으면
`fields.get()`(973건), `cookies.get()`, `date.get()` 같은 비 HTTP 호출을 오탐한다.
반드시 `axios.create()` 선언을 실제로 추적해야 한다.

### 호출 대상 분류

FE→BE 매칭률의 분모를 정할 때 다음을 제외한다.

| 분류 | 판정 | 저장소 B 실측 |
|---|---|---|
| `STATIC` | 정적 자원 확장자(`.json` 등)로 끝남 | 207건 |
| `EXTERNAL` | `http://`, `https://` 로 시작 | 25건 |
| `EMPTY` | 빈 URL (`axios.get('')`, 화면 틀만 잡은 더미 저장소) — 12주차 추가 | 7건 |
| `API` | 나머지 | 863건 |

정적 JSON 로딩과 외부 도메인 호출은 백엔드 endpoint 가 아니다.
분모에 넣으면 매칭 실패로 집계되어 지표가 실제보다 나쁘게 나온다.

### 호출 위치 → 컴포넌트 연결

API 호출이 있는 함수에서 상위로 올라가며 COMPONENT 노드를 찾는다.
직접 컴포넌트 안에 있으면 바로 연결, 별도 api 모듈에 있으면
`IMPORTS` 와 `CALLS` 엣지를 따라 컴포넌트까지 도달한다.

```text
MemberMng.tsx (COMPONENT)
   ├ CALLS ──► memberApi.updateMember (FUNCTION, api/member.ts)
   │                  └ REQUESTS ──► POST /api/member/update (API)
   └ SCREEN /member 이 RENDERS 로 MemberMng 를 가리킴
```

---

## 4.7 Frontend ↔ Backend Endpoint 매칭

두 쪽 endpoint 문자열을 같은 정규형으로 만든 뒤 매칭한다.

### 정규형

```text
1. 소문자 method + 공백 + 경로
2. 선행/후행 슬래시 정리, 중복 슬래시 축약
3. 경로 변수 통일:  {id}   ${id}   :id   →   {}
4. context-path 제거 (설정값, 기본 없음)
5. query string 제거
```

### 매칭 순서

| 순서 | 방식 | confidence 배수 |
|---|---|---|
| 1 | 완전 일치 | 1.0 |
| 2 | 와일드카드 패턴 일치 (`{}` 는 한 세그먼트) | 0.9 |
| 3 | 선행 와일드카드 제거 후 일치 / 접미 일치 (아래) | 0.9 / 0.8 |
| 4 | 세그먼트 안 와일드카드 (`selectChart{}` → `selectChart1`, `selectChart2` …) — 12주차 추가 | 0.7 |
| 5 | method 무시하고 경로만 일치 | 0.5 |
| 6 | 매칭 실패 | 실패 유형을 분류해 집계 (아래 12주차 보완) |

한 FE 호출이 N 개 BE endpoint 에 매칭되면 각각 1/N 을 곱한다.
최종 `REQUESTS` 엣지 confidence = URL 해석 confidence × 매칭 배수 × (1/N).

### baseURL 이 변수인 경우 — 접미 매칭

```javascript
axiosts.post(`${AppUrl.서비스 1}/${AppUrl.version}/usr/perm/S1UserPerm/selectPermit`)
```

이런 호출은 `/{}/{}/usr/perm/S1UserPerm/selectPermit` 이 되어
백엔드의 `/v1/usr/perm/S1UserPerm/selectPermit` 과 세그먼트 수가 달라 매칭되지 않는다.
**실측: 저장소 B 의 FE 경로 881개 중 731개가 이 형태다.**

> **규칙**: 선행 와일드카드 세그먼트를 모두 제거한 뒤, 백엔드 경로의
> 세그먼트 정렬 접미와 비교한다. 오탐을 막기 위해 접미는 최소 3세그먼트를 요구한다.
> confidence 배수 0.8.

이 규칙 하나로 저장소 B 매칭률이 0% → 64.5% 가 됐고,
정적/외부 호출을 분모에서 뺀 뒤 81.8% 가 됐다.

### W4 실측 결과 (문서 4.9 목표 대비)

| 지표 | 목표 | 저장소 A | 저장소 B |
|---|---|---|---|
| FE endpoint 확정률 | 70% | **97.3%** | **99.1%** |
| FE-BE 매칭률 | 85% | **93.3%** | 81.8% |
| SCREEN 노드 | — | 41 | 307 |
| REQUESTS 엣지 | — | 168 | 706 |

**저장소 B 가 85% 에 미달하는 이유**: 남은 157건은 이 저장소에 없는 백엔드를 부른다.
`standard/*`, `translation/element`, `users/sign_in` 은 프런트엔드의 별도 제품 모듈이 다른 서비스를 호출하는 것이고,
`/api/auth/*`, `/api/chat` 은 사용한 React 템플릿에 딸려온 예제 코드다.
분석 대상 저장소 밖의 서비스는 원리적으로 매칭할 수 없다. 한계로 보고한다.

### 12주차 보완 — 실패 유형 분류 (TC-07)

W4 의 설명은 손으로 훑어본 것이었다. 12주차에 실패 호출을 전부 뽑아(`runEngine --unmatched <파일>`) 유형을 나눴다.
분류는 엔진이 자동으로 한다. 실패한 호출의 **상위 경로**(마지막 세그먼트를 뺀 부분, 보통 컨트롤러)가
어떤 API 경로에든 들어 있으면 "메서드 없음", 아니면 "컨트롤러 없음" 이다.

| 유형 | 판정 | 저장소 B | 의미 |
|---|---|---|---|
| 빈 URL | URL 이 빈 문자열 | 7 | 더미 코드. 분모에서 뺀다 (`EMPTY`) |
| 세그먼트 안 와일드카드 | `selectChart${no}` | 3 | **매칭 규칙 결함** → 매칭 순서 4 로 보완 |
| 컨트롤러 없음 | 상위 경로부터 백엔드에 없음 | 119 | 백엔드가 저장소 밖 (별도 제품의 표준화 API 37, 백엔드가 없는 운영관리 모듈 67, 템플릿 예제 3 등) |
| 메서드 없음 | 컨트롤러는 있고 그 메서드가 없음 | 28 | 프런트가 없는 API 를 부른다 (다른 컨트롤러로 옮겨 간 메서드, 이름이 바뀐 메서드, 백엔드에 없는 경로 변수 등) |

157건 중 매칭 규칙이 놓친 것은 3건이었고, 나머지는 대상 코드의 상태였다.
"메서드 없음" 28건은 실제로 호출하면 404 가 나는 코드라, 영향 분석과 별개로 **프런트-백엔드 불일치 탐지** 결과로 쓸 수 있다.

| 지표 | 정의 | 저장소 A | 저장소 B |
|---|---|---|---|
| FE-BE 매칭률 (원래 정의) | 매칭 / API 호출 | 98.5% (194/197) | **82.8%** (710/857) |
| 범위 안 매칭률 | 매칭 / (API 호출 − 컨트롤러 없음) | 99.5% | **96.2%** (710/738) |

- 범위 안 매칭률은 정적 파일·외부 URL 을 분모에서 빼는 것과 같은 논리다. 저장소에 없는 백엔드는 원리적으로 매칭할 수 없다.
- 원래 정의의 지표도 함께 보고한다. 목표 85% 판정을 어느 지표로 할지는 테스트 결과서에 근거와 함께 적는다.
- 저장소 A 의 숫자가 W4(93.3%)보다 오른 것은 W4 이후 저장소 A 에 커밋이 쌓여 분모가 된 호출 수가 180 → 197건으로 달라졌기 때문이다.
- 남은 규칙 결함 1건: `const url = 조건 ? 'a' : 'b'` 처럼 변수에 담은 삼항식 URL. 두 값을 모두 해석하려면 ts-analyzer 가 지역 변수를 따라가야 한다.

---

## 4.8 테스트 코드 추출

| AST 노드 | 조건 | 생성 |
|---|---|---|
| `@Test`, `@ParameterizedTest` 메서드 | JUnit 5 | TEST 노드 |
| 테스트 클래스 | `@SpringBootTest`, `@WebMvcTest`, `@MybatisTest` | TEST 노드 + 종류 metadata |
| 테스트 내 메서드 호출 | 대상이 프로덕션 노드 | `TESTS` 엣지, confidence 1.0 |
| 클래스명 `XxxTest` | `Xxx` 클래스 존재 | `TESTS` 엣지 (클래스 단위), confidence 0.7 |
| `mockMvc.perform(post("/api/..."))` | MockMvc | TEST → API `TESTS` 엣지, confidence 0.9 |

AST 기반 매핑을 1순위로 하고, naming convention 은 AST 로 아무 관계도 찾지 못한
테스트에만 적용한다. `@Mock` 으로 대체된 의존은 실제로 실행되지 않으므로
`TESTS` 엣지에서 제외한다 — 이것이 naming convention 단독 방식보다 정확한 이유다.

---

## 4.9 추출 규칙 커버리지 자체 점검

각 규칙마다 샘플 프로젝트에서 다음을 측정하고 W4 종료 시 보고한다.

| 지표 | 목표 |
|---|---|
| Java 메서드 호출 중 타입 해석 성공률 | 95% 이상 |
| Controller endpoint 추출 성공률 | 100% |
| Mapper 메서드 ↔ XML statement 연결률 | 98% 이상 |
| SQL 문 중 테이블 추출 성공률 (정규식 fallback 제외) | 90% 이상 |
| FE API 호출 중 endpoint 확정률 | 70% 이상 |
| FE-BE endpoint 매칭 성공률 | 85% 이상 |

목표 미달 시 해당 규칙을 보강하고, 보강이 불가능하면 논문의 한계점으로 명시 보고한다.
