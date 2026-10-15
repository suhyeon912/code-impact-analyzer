# ts-analyzer

Spring 백엔드 분석기가 자식 프로세스로 실행하는 프런트엔드 분석 사이드카.

```bash
node index.js --project <프로젝트 루트> [--pretty]
```

stdout 으로 JSON 을 내보낸다. 진단 메시지는 전부 stderr 로 보낸다.

- 대상 확장자: `.ts` `.tsx` `.js` `.jsx`
- 산출: FILE / FUNCTION / COMPONENT / SCREEN / UNKNOWN 노드,
  CONTAINS / IMPORTS / CALLS / RENDERS 엣지, 그리고 `apiCalls` 목록
- FE ↔ BE endpoint 매칭은 Java 쪽(`EndpointPath`)에서 수행한다.
  같은 정규화 규칙을 두 곳에 두면 반드시 어긋나기 때문이다.

타입 체커를 쓰지 않고 import 문 기반으로 참조를 해석한다.
파일 2,000개 규모에서 타입 체커를 돌리면 분석 시간이 분 단위로 늘어나는데,
필요한 정보(어느 모듈의 무엇을 부르는가)는 import 문만으로 충분히 얻을 수 있다.
