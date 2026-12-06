---
title: "전파 속성 7가지를 전부 돌려 봤습니다 (REQUIRES_NEW의 커넥션, readOnly 합류, rollback-only)"
description: "바깥 트랜잭션이 없을 때, 읽기·쓰기 트랜잭션 안일 때, readOnly 트랜잭션 안일 때. 7가지 전파 속성을 세 상황에서 모두 실행하고 커넥션 ID와 general log로 확인했습니다."
date: 2026-12-06
project: "공통"
tags: ["Spring", "트랜잭션", "전파", "HikariCP", "JPA"]
---

## [배경 - SUPPORTS가 왜 트랜잭션을 안 여는가]

[요청 300건에 쿼리 5,400건](/posts/65-readonly-transaction-extra-queries/)의 해법은 `@Transactional(readOnly = true, propagation = SUPPORTS)`였습니다. 트랜잭션은 열지 않고 readOnly 표시만 세운다는 설명을 이해하려면 전파(propagation)를 알아야 해요.

전파 속성은 7개입니다. 대부분은 REQUIRED만 쓰고, 가끔 REQUIRES_NEW를 씁니다. 나머지는 문서의 표로만 알고 있었어요. 그래서 7개를 전부, 세 가지 상황에서 실행해 봤습니다.

1. 바깥에 트랜잭션이 없을 때
2. 바깥이 `@Transactional`(읽기·쓰기)일 때
3. 바깥이 `@Transactional(readOnly = true)`일 때

안쪽 메서드는 실행되는 순간의 상태를 돌려줍니다. 실제 트랜잭션이 있는지(`isActualTransactionActive`), 트랜잭션 이름, readOnly 표시, 그리고 **MySQL의 `connection_id()`**예요. 커넥션 ID가 같으면 같은 물리 커넥션, 즉 같은 DB 트랜잭션을 쓴다는 뜻입니다. 실험 환경은 65번 글과 같습니다.

## [개념 - 물리 트랜잭션과 논리 트랜잭션]

`@Transactional`은 프록시로 동작합니다. 메서드를 부르면 프록시의 `TransactionInterceptor`가 먼저 `PlatformTransactionManager.getTransaction()`을 부르고, 메서드가 끝나면 커밋하거나 롤백해요. 그래서 같은 클래스 안에서 자기 메서드를 부르면 전파 속성이 적용되지 않습니다. 이 부분은 [Spring AOP 프록시 글](/posts/46-spring-aop-proxy-internals/)에서 다뤘어요. 이 실험은 바깥과 안쪽을 다른 빈으로 나눴습니다.

Spring 문서는 트랜잭션을 두 층으로 설명합니다.

- **물리 트랜잭션**: 실제 DB 커넥션 위의 트랜잭션입니다. `SET autocommit=0`부터 `COMMIT`까지예요.
- **논리 트랜잭션**: `@Transactional`이 붙은 메서드 하나하나입니다. 여러 논리 트랜잭션이 물리 트랜잭션 하나를 나눠 쓸 수 있어요.

전파 속성은 "바깥에 물리 트랜잭션이 있을 때와 없을 때, 이 논리 트랜잭션이 어떻게 행동할지"를 정합니다.

## [실험 - 7가지 × 3가지 상황]

| 전파 | 바깥 없음 | 바깥 있음 |
| --- | --- | --- |
| `REQUIRED` (기본) | 새로 연다 | 참여 |
| `REQUIRES_NEW` | 새로 연다 | **새로 연다 (커넥션 2개)** |
| `SUPPORTS` | **없이 실행** | 참여 |
| `NOT_SUPPORTED` | 없이 실행 | **바깥을 멈춤 (커넥션 2개)** |
| `MANDATORY` | 예외 | 참여 |
| `NEVER` | 없이 실행 | 예외 |
| `NESTED` | 새로 연다 | 예외 (JPA) |

바깥이 읽기·쓰기일 때와 readOnly일 때는 결과가 같았고, readOnly 표시만 달랐습니다(3번에서 다룹니다). 예외는 `MANDATORY`와 `NEVER`가 `IllegalTransactionStateException`, `NESTED`가 `NestedTransactionNotSupportedException`이에요.

표만 보면 문서와 같습니다. 숫자를 보면 문서에서 지나치기 쉬운 부분이 몇 개 드러나요.

### 1. REQUIRES_NEW와 NOT_SUPPORTED는 커넥션을 하나 더 빌린다

바깥 트랜잭션 안에서 REQUIRES_NEW를 부르면, 안쪽의 `connection_id()`가 바깥과 달랐습니다(848 → 849). NOT_SUPPORTED도 마찬가지예요. 바깥 트랜잭션은 끝나지 않았으니 커넥션 848을 계속 쥐고 있고, 안쪽은 풀에서 849를 새로 빌립니다. **요청 하나가 커넥션 두 개를 동시에 쥐는 것**이에요.

풀 크기가 10일 때 이것이 어떤 결과를 내는지 쟀습니다. 바깥 `@Transactional`이 쿼리 하나로 커넥션을 잡고 300ms 일한 뒤 REQUIRES_NEW 메서드를 부릅니다. 이 요청을 동시에 N개 보냈어요.

<img src="/diagrams/67/requires-new-pool-exhaustion.webp" alt="동시 요청 9개까지는 모두 성공하고 10개부터는 모두 3초 뒤 Connection is not available 로 실패한다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

| 동시 요청 | 성공 | 실패 | 가장 긴 대기 |
| --- | --- | --- | --- |
| 9 | 9 | 0 | 39ms |
| **10** | **0** | **10** | 3,012ms |
| 20 | 1 | 19 | 3,016ms |

9에서 10으로 넘어가는 순간 **전부** 실패합니다. 10개 요청이 바깥 커넥션 10개를 모두 쥔 채, 각자 11번째 커넥션을 기다리거든요. 아무도 돌려주지 않으니 3초 타임아웃까지 기다렸다가 같이 죽습니다. 일종의 교착 상태예요. 풀 크기를 1로 두고 요청 하나만 보내도 같은 일이 일어났습니다.

느려지는 게 아니라 **임계점에서 무너지는** 모양은 [트랜잭션 안에서 외부 API를 부르는 글](/posts/10-transactional-external-call/)에서 본 것과 같습니다. REQUIRES_NEW가 필요하면 풀 크기를 "동시 요청 × 요청당 최대 커넥션 수"로 잡거나, 바깥 트랜잭션을 끝낸 뒤에 부르도록 순서를 바꿔야 해요.

### 2. SUPPORTS는 트랜잭션 없이도 "동기화"를 켠다

바깥이 없을 때 SUPPORTS의 결과는 `actualTx: false`였습니다. 그런데 트랜잭션 이름(`lab.TxInner.supports`)은 서 있었어요. 실제 트랜잭션은 없는데 **트랜잭션 동기화**는 켜졌다는 뜻입니다.

`AbstractPlatformTransactionManager`의 동기화 기본값은 `SYNCHRONIZATION_ALWAYS`예요. 실제 트랜잭션이 없는 "빈 트랜잭션"에도 동기화를 켭니다. 그래서 `readOnly = true`를 같이 주면 readOnly 표시도 섭니다. 65번 글의 `@ReadOnlyQuery`가 이 동작에 기대고 있어요. 동기화가 켜져 있으니 경계 안에서는 `EntityManager` 하나가 스레드에 묶이고, 커넥션도 첫 쿼리에서 빌려 경계가 끝날 때 돌려줍니다.

### 3. readOnly는 참여하는 쪽이 아니라 처음 연 쪽이 정한다

REQUIRED로 참여하는 안쪽 메서드에 붙은 readOnly는 무시됩니다. 반대 방향도 마찬가지예요.

| 바깥 | 안쪽 | 안쪽에서 본 readOnly 표시 |
| --- | --- | --- |
| `@Transactional` | `@Transactional(readOnly = true)` | **false** |
| `@Transactional(readOnly = true)` | `@Transactional` | **true** |

두 번째 경우가 위험합니다. readOnly 트랜잭션 안에서 부른 쓰기 메서드가 엔티티를 바꿨더니 **예외 없이 저장되지 않았어요.** 세션이 flush 모드 `MANUAL`이고 엔티티가 읽기 전용으로 읽혔기 때문입니다([영속성 컨텍스트 글](/posts/66-jpa-persistence-context-flush/)). 네이티브 UPDATE를 직접 날리면 이번에는 MySQL까지 가기 전에 드라이버가 막았습니다.

```
SQLException: Connection is read-only. Queries leading to data modification are not allowed
```

Connector/J는 `setReadOnly(true)`가 걸린 커넥션에서 데이터를 바꾸는 쿼리를 클라이언트 쪽에서 거부해요. 이 경우는 실패가 드러나니 차라리 낫습니다. 엔티티 수정은 조용히 사라지니 더 위험해요.

Spring은 참여할 때 속성이 맞는지 검사하지 않습니다. `AbstractPlatformTransactionManager`의 `validateExistingTransaction`을 켜면, readOnly가 아닌 메서드가 readOnly 트랜잭션에 참여하려 할 때 예외를 던집니다. 두 번째 경우를 미리 잡아 주는 설정이에요. 기본값은 꺼져 있습니다.

### 4. 안쪽 예외를 잡아도 바깥이 롤백된다

<img src="/diagrams/67/general-log-rollback.webp" alt="general log: REQUIRED 안쪽 예외를 잡으면 바깥은 ROLLBACK 되고 UnexpectedRollbackException, REQUIRES_NEW 는 안쪽만 ROLLBACK 되고 바깥은 COMMIT, NESTED 는 savepoint 미지원으로 전체 ROLLBACK" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

[1]은 바깥 `@Transactional`이 REQUIRED 안쪽 메서드를 부르고, 안쪽이 던진 예외를 바깥이 잡은 경우입니다. 바깥은 정상으로 끝났는데 커밋 대신 `ROLLBACK`이 나가고 `UnexpectedRollbackException`이 터졌어요.

안쪽 논리 트랜잭션이 예외로 끝날 때 Spring은 물리 트랜잭션에 **rollback-only 표시**를 남깁니다. 안쪽은 물리 트랜잭션을 직접 롤백할 권한이 없으니 표시만 하는 거예요. 바깥이 커밋하려다 이 표시를 보고 롤백한 뒤, "조용히 롤백했다"는 예외로 알려 줍니다.

[2]는 안쪽이 REQUIRES_NEW인 경우입니다. 안쪽은 자기 커넥션(866)에서 롤백되고, 바깥(865)은 커밋했어요. 안쪽 실패를 바깥과 떼어 놓으려면 REQUIRES_NEW가 맞습니다. 대신 1번의 커넥션 문제를 같이 가져와요.

### 5. NESTED는 JPA에서 쓸 수 없었다

NESTED는 바깥 트랜잭션 안에 savepoint를 만들고, 안쪽이 실패하면 savepoint까지만 되돌리는 방식입니다. 커넥션을 하나만 쓰면서 안쪽 실패를 격리할 수 있으니 REQUIRES_NEW보다 좋아 보여요.

그런데 `JpaTransactionManager`에서는 동작하지 않았습니다. 기본 설정에서는 `nestedTransactionAllowed`가 꺼져 있다는 예외가 났고, 켜자 이번에는 다음 예외가 났어요.

```
NestedTransactionNotSupportedException: JpaDialect does not support savepoints
```

[3]의 로그를 보면 바깥이 넣은 INSERT까지 전부 롤백됐습니다. savepoint가 필요하면 JDBC 기반의 `DataSourceTransactionManager`(JdbcTemplate, MyBatis)를 써야 해요.

## [정리 - 언제 무엇을 쓰는가]

| 전파 | 쓰는 곳 | 조심할 점 |
| --- | --- | --- |
| `REQUIRED` | 대부분 | 안쪽 예외를 잡아도 바깥이 롤백된다 |
| `REQUIRES_NEW` | 바깥과 결과를 분리할 로그·이력 저장 | 커넥션 2개. 풀 크기와 동시성을 같이 계산 |
| `SUPPORTS` | 트랜잭션이 필요 없는 조회 (`readOnly`와 함께) | 쿼리마다 autocommit이라 쿼리 사이 일관성이 없다 |
| `NOT_SUPPORTED` | 긴 외부 호출을 트랜잭션 밖으로 | 바깥 커넥션은 계속 쥐고 있다 |
| `MANDATORY` | "반드시 바깥 트랜잭션 안에서 불려야 하는" 메서드의 방어 | |
| `NEVER` | 트랜잭션 안에서 부르면 안 되는 메서드의 방어 | |
| `NESTED` | JDBC 트랜잭션 매니저에서 부분 롤백 | JPA에서는 쓸 수 없다 |

NOT_SUPPORTED는 이름과 달리 바깥 커넥션을 놓아 주지 않습니다. 외부 호출 동안 커넥션을 반납하고 싶다면 트랜잭션 경계를 나누는 수밖에 없어요([10번 글](/posts/10-transactional-external-call/)).

## [결론]

전파 속성은 "바깥 물리 트랜잭션에 참여할지, 새로 열지, 없이 갈지"를 정합니다. 7개를 모두 돌려 보니 문서의 표에는 드러나지 않는 세 가지가 보였어요.

1. **REQUIRES_NEW와 NOT_SUPPORTED는 커넥션을 하나 더 빌립니다.** 풀 10개에 동시 요청 10개면 전부 실패했습니다.
2. **readOnly는 처음 연 트랜잭션이 정합니다.** readOnly 트랜잭션에 참여한 쓰기는 예외 없이 사라졌어요.
3. **SUPPORTS는 트랜잭션 없이도 동기화와 readOnly 표시를 세웁니다.** 65번 글의 `@ReadOnlyQuery`가 이 동작을 씁니다.

readOnly 표시를 누가 읽고 커넥션을 어디로 보내는지는 [커넥션 상태와 라우팅 글](/posts/68-jdbc-session-state-routing/)에서 이어집니다.

## [참고 자료]

- [Spring Framework, Transaction Propagation](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/tx-propagation.html): 물리·논리 트랜잭션, REQUIRED와 REQUIRES_NEW, NESTED
- [Spring Framework, Using @Transactional](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html): 프록시 모드와 자기 호출
- [Spring Framework, Rolling Back a Declarative Transaction](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/rolling-back.html)
- [AbstractPlatformTransactionManager (Javadoc)](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/transaction/support/AbstractPlatformTransactionManager.html): `SYNCHRONIZATION_ALWAYS`, `validateExistingTransaction`, `nestedTransactionAllowed`
- [JpaTransactionManager (Javadoc)](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/orm/jpa/JpaTransactionManager.html)
- 카카오페이 기술 블로그, [JPA Transactional 잘 알고 쓰고 계신가요?](https://tech.kakaopay.com/post/jpa-transactional-bri/): SUPPORTS 기반 `@ReadOnlyTransactional` 사례
