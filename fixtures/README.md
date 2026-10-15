# fixtures

## sample-project

검증용 최소 프로젝트. Controller → Service(interface) → Impl → Mapper → XML → `PT_MEMBER` 체인과,
같은 테이블을 공유하는 `AuthService` 경로를 의도적으로 포함한다.

**git 이력 2개를 회귀 테스트용으로 고정해 두었다.**

| 커밋 | 내용 |
|---|---|
| 1번째 | 초기 상태 |
| 2번째 | 변경 심볼 매핑 3가지 경우를 한 번에 담은 변경 |

두 번째 커밋은 다음 세 가지를 동시에 포함한다.

| 변경 | 기대 결과 |
|---|---|
| `MemberServiceImpl.updateMember` 본문 1줄 | `line-overlap` — 그 메서드만 |
| `Member` 에 필드 `email` 추가 | `class-structure` — 그 클래스의 accessor 전부 승격 |
| `MemberService` 에 import 추가 | **무시** — 심볼 없음 |

### 실행

```cmd
gradlew.bat runEngine -Pargs="--project fixtures/sample-project --base HEAD~1"
```

기대 출력: 변경 파일 3개, 변경 심볼 7개
(accessor 6 × `class-structure`, `updateMember` × `line-overlap`).
이 숫자가 달라지면 변경 심볼 매핑 규칙이 바뀐 것이다.
