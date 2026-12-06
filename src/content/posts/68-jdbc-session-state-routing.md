---
title: "커넥션 하나에 붙은 상태들 (autocommit, READ ONLY, 그리고 복제본 라우팅)"
description: "JDBC 커넥션은 세션 상태를 들고 풀에서 재사용됩니다. 그 상태를 누가 바꾸고 되돌리는지, readOnly 표시가 언제 라우팅에 반영되는지, 복제 지연이 무엇을 깨는지 MySQL 복제본을 띄워 확인했습니다."
date: 2026-12-06
project: "코리안쌤"
tags: ["MySQL", "JDBC", "HikariCP", "Spring", "Replication", "트랜잭션"]
---

## [배경 - SET 문은 누가 보내는가]

[요청 300건에 쿼리 5,400건](/posts/65-readonly-transaction-extra-queries/)에서 readOnly 트랜잭션 하나가 `SET autocommit`, `SET SESSION TRANSACTION READ ONLY` 같은 문장을 다섯 개 더 보낸다는 것을 쟀습니다. 이 글은 그 문장들이 왜 필요한지에서 시작해요. 답은 **커넥션이 상태를 가진 채로 재사용된다**는 데 있습니다.

그리고 코리안쌤이 readOnly를 꼭 지켜야 했던 이유인 복제본 라우팅을 다룹니다. 라우팅은 readOnly 표시를 읽어서 커넥션을 고르는데, 그 표시가 **언제** 서는지에 따라 결과가 달라져요. 이번에는 MySQL 복제본을 실제로 띄워 확인했습니다. 마스터는 `server_id=1`, 복제본은 `server_id=2`이고, 비동기 복제로 연결했어요. 나머지 환경은 65번 글과 같습니다.

## [개념 - 커넥션의 세션 상태]

### MySQL 세션은 설정을 기억한다

JDBC 커넥션 하나는 MySQL 세션 하나입니다. 세션은 몇 가지 설정을 기억해요.

| 세션 상태 | MySQL 문장 | 의미 |
| --- | --- | --- |
| autocommit | `SET autocommit=0` | 끄면 `COMMIT`까지 한 트랜잭션 |
| 접근 모드 | `SET SESSION TRANSACTION READ ONLY` | 이후 트랜잭션에서 쓰기 금지 |
| 격리 수준 | `SET SESSION TRANSACTION ISOLATION LEVEL …` | ReadView를 언제 만드는가 |

JDBC에서는 각각 `setAutoCommit()`, `setReadOnly()`, `setTransactionIsolation()`으로 바꿉니다.

MySQL 매뉴얼에 따르면 autocommit이 켜져 있으면 **문장 하나가 곧 트랜잭션 하나**입니다. 문장이 에러 없이 끝나면 바로 커밋해요. 여러 문장을 한 트랜잭션으로 묶으려면 autocommit을 꺼야 하고, 그래서 Spring은 트랜잭션을 시작할 때 `SET autocommit=0`을 보냅니다. 격리 수준과 ReadView는 [InnoDB 글](/posts/44-mysql-innodb-internals/)의 MVCC 부분에 정리했어요.

`SET SESSION TRANSACTION READ ONLY`는 이름처럼 **세션** 설정입니다. 이 문장 뒤에 시작하는 모든 트랜잭션에 적용돼요. 그래서 끝나면 되돌려야 합니다.

### 풀이 있으니 되돌려야 한다

HikariCP 같은 커넥션 풀은 커넥션을 닫지 않고 다음 요청에 빌려줍니다. 앞 요청이 `READ ONLY`로 바꿔 놓은 커넥션을 다음 요청이 그대로 받으면, 그 요청의 쓰기가 전부 실패해요. 그래서 Spring은 트랜잭션이 끝나면 바꾼 상태를 원래대로 돌려놓습니다.

```
SET SESSION TRANSACTION READ ONLY   ← 시작: setReadOnly(true)
SET autocommit=0                    ← 시작: setAutoCommit(false)
select ...
COMMIT
SET autocommit=1                    ← 끝: 되돌리기
SET SESSION TRANSACTION READ WRITE  ← 끝: 되돌리기
```

트랜잭션 하나에 문장 다섯 개가 붙는 이유가 이것입니다. 상태를 바꾸고, 쓰고, 되돌려요.

### 드라이버 옵션이 줄여 주는 것과 못 줄이는 것

MySQL Connector/J에는 이 왕복을 줄이는 옵션이 있습니다. 매뉴얼의 설명과 실측 결과를 같이 정리했어요.

| 옵션 (기본값) | 하는 일 | 실측 효과 |
| --- | --- | --- |
| `useLocalSessionState` (false) | autocommit 값을 드라이버가 기억 | 줄지 않음 |
| `useLocalTransactionState` (false) | 진행 중인 트랜잭션이 없으면 COMMIT 생략 | 빈 트랜잭션만 5 → 4 |
| `readOnlyPropagatesToServer` (true) | `setReadOnly()`를 서버에 SET으로 전달 | 끄면 2줄 빠짐, 서버 쓰기 차단 잃음 |

`useLocalSessionState`가 SET을 줄이지 못한 이유는, Spring이 트랜잭션마다 값을 실제로 바꾸기 때문입니다. 값이 이미 같을 때만 생략하는 옵션이에요.

`readOnlyPropagatesToServer`를 꺼도 쓰기가 완전히 열리지는 않습니다. [전파 글](/posts/67-spring-transaction-propagation/)에서 본 것처럼, Connector/J는 `setReadOnly(true)`가 걸린 커넥션에서 데이터를 바꾸는 쿼리를 클라이언트 쪽에서 먼저 거부해요(`Connection is read-only. Queries leading to data modification are not allowed`).

### 풀의 autocommit을 끄면

풀에서 꺼낼 때부터 autocommit을 꺼 두면 `SET autocommit` 두 줄이 사라집니다(Hikari `auto-commit: false` + Hibernate `provider_disables_autocommit: true`). 그런데 트랜잭션 없이 쿼리를 실행한 커넥션은 끝나지 않은 트랜잭션을 들고 풀로 돌아와요. HikariCP는 이런 커넥션을 돌려받을 때 `ROLLBACK`을 보냅니다. 트랜잭션 없는 조회가 요청당 3문장에서 **6문장**이 됐어요.

### 커넥션을 빌릴 때도 왕복이 있다

HikariCP는 커넥션을 빌려줄 때, 마지막 사용 후 일정 시간(`aliveBypassWindowMs`, 기본 500ms)이 지났으면 살아 있는지 확인합니다. MySQL에서는 ping 한 번, 즉 왕복 한 번이에요. 서울에서는 1ms라 문제가 없지만, 서울 마스터까지 약 100ms인 싱가포르 인스턴스에서는 커넥션을 빌릴 때마다 100ms가 붙었습니다. 코리안쌤은 싱가포르 설정에서만 이 값을 10초로 늘렸어요. 대신 그 10초 안에 끊긴 커넥션은 확인 없이 빌려주니, 마스터 재시작 직후에는 풀 크기만큼의 요청이 실패할 수 있습니다. 이 트레이드오프는 설정 코드에 주석으로 남겨 두었어요.

## [라우팅 - readOnly 표시는 언제 서는가]

### 라우팅 DataSource의 구조

코리안쌤의 라우팅은 Spring의 `AbstractRoutingDataSource`를 씁니다. `getConnection()`이 불리는 순간 `determineCurrentLookupKey()`를 호출하고, 그 값으로 마스터 풀과 복제본 풀 중 하나를 고르는 방식이에요. 판정 기준은 `TransactionSynchronizationManager.isCurrentTransactionReadOnly()`입니다.

여기에 함정이 있습니다. **판정은 커넥션을 빌리는 순간 한 번** 일어나요. 그 순간 readOnly 표시가 서 있지 않으면 마스터로 갑니다.

### 실험: LazyConnectionDataSourceProxy가 없으면

같은 라우팅 DataSource를 `LazyConnectionDataSourceProxy`로 감쌌을 때와 감싸지 않았을 때, 경계별로 `@@server_id`를 읽었습니다.

<img src="/diagrams/68/routing-lazy-proxy.webp" alt="LazyConnectionDataSourceProxy 가 없으면 readOnly 트랜잭션이 server_id 1(마스터)로 가고, 있으면 2(복제본)로 간다. readOnly + SUPPORTS 는 둘 다 복제본" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

| 경계 | readOnly 표시 | 프록시 없음 | 프록시 있음 |
| --- | --- | --- | --- |
| `@Transactional(readOnly = true)` | true | **마스터 (1)** | 복제본 (2) |
| `@Transactional` | false | 마스터 | 마스터 |
| `readOnly = true` + `SUPPORTS` | true | 복제본 | 복제본 |
| 경계 없음 | false | 마스터 | 마스터 |

프록시가 없으면 **readOnly 트랜잭션이 마스터로 갔습니다.** readOnly 표시는 `true`인데도요.

순서 때문입니다. `JpaTransactionManager`는 트랜잭션을 시작할 때(`doBegin`) 커넥션을 먼저 빌려서 `setReadOnly`, `setAutoCommit`을 겁니다. readOnly 표시를 스레드에 세우는 일(`prepareSynchronization`)은 그다음이에요. 커넥션을 빌리는 순간에는 표시가 아직 없으니 라우팅은 마스터를 고릅니다.

`LazyConnectionDataSourceProxy`는 `getConnection()`이 불려도 진짜 커넥션을 빌리지 않고 프록시를 돌려줍니다. `setReadOnly`, `setAutoCommit` 호출은 기억만 해 두고, **첫 쿼리를 실행할 때** 진짜 커넥션을 빌려요. 그때는 readOnly 표시가 서 있으니 라우팅이 복제본을 고릅니다. 코리안쌤의 라우팅 설정이 이 프록시로 감싸는 이유이고, 설정 코드에도 "커넥션 획득을 첫 쿼리 시점까지 미뤄야 라우팅 결정 때 readOnly 플래그가 서 있다"는 주석이 붙어 있어요.

readOnly + SUPPORTS는 프록시가 없어도 복제본으로 갔습니다. 실제 트랜잭션이 없으니 `doBegin`이 커넥션을 미리 빌리지 않고, 첫 쿼리에서 빌리거든요. 그때는 표시가 이미 서 있습니다.

## [복제 지연 - 방금 쓴 값이 안 보인다]

### MySQL 복제는 비동기다

마스터에서 커밋된 변경은 바이너리 로그에 적히고, 복제본이 그것을 받아 다시 실행합니다. 기본 복제는 비동기라서, 마스터의 커밋이 끝난 순간 복제본에는 아직 반영되지 않았을 수 있어요. 이 차이가 **복제 지연**입니다.

지연을 일부러 만들려고 복제본에 `SOURCE_DELAY=1`을 걸었습니다. 매뉴얼에 따르면 복제본은 소스에서 커밋된 트랜잭션을 최소 N초가 지난 뒤에 실행해요. 그 상태에서 리뷰를 하나 쓰고(마스터), 곧바로 300ms 간격으로 readOnly 트랜잭션에서 리뷰 수를 셌습니다(복제본).

<img src="/diagrams/68/replication-lag-read-after-write.webp" alt="SOURCE_DELAY=1 에서 쓰기 직후 readOnly 조회는 약 2초 동안 옛 값 20 을 읽고 2234ms 에 21 을 읽는다. 지연 0 에서는 첫 조회부터 새 값" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

| 복제 지연 | 마스터 | 복제본에서 읽은 값 |
| --- | --- | --- |
| `SOURCE_DELAY=1` | 20 → 21 | 1,916ms까지 **20**, 2,234ms에 21 |
| `SOURCE_DELAY=0` | 21 → 22 | 29ms부터 22 |

지연을 1초로 걸었는데 옛 값은 2초 가까이 보였습니다. 매뉴얼도 "최소 N초 뒤"에 실행한다고만 하니, 실제 지연은 설정값보다 길 수 있어요. 사용자가 리뷰를 쓰고 목록으로 돌아왔는데 자기 리뷰가 없는 상황이 이것입니다. **read-after-write 문제**라고 불러요.

### 코리안쌤의 대응

라우팅을 켜는 순간 이 문제를 같이 풀어야 합니다. 코리안쌤의 라우팅 DataSource는 readOnly 표시를 보기 전에 다음을 차례로 확인해요.

1. **복제 지연 폴백.** 전용 커넥션 하나로 복제본의 `SHOW REPLICA STATUS`를 주기적으로 확인합니다. 지연이 임계값을 넘으면 모든 조회를 마스터로 보내요.
2. **요청 단위 마스터 고정.** 인증 흐름처럼 회원을 특정할 수 없는 요청은 요청 전체를 마스터로 보냅니다.
3. **최근 쓰기 표시.** 회원이 쓰기 트랜잭션을 커밋하면 그 회원에게 짧은 시간(TTL) 동안 표시를 남깁니다. 표시가 있는 동안 그 회원의 조회는 마스터로 가요.
4. 위에 해당하지 않으면 readOnly 표시를 보고 복제본으로 보냅니다.

3번의 TTL은 실측한 복제 지연을 보고 정했습니다. 다만 이 표시 때문에 생기는 부작용도 있어요. 홈 화면은 매 요청 마스터에서 읽으려고 쓰기 트랜잭션을 하나 여는데, 그 커밋이 최근 쓰기 표시를 남겨서 같은 요청의 나머지 조회도 마스터로 갑니다. [65번 글](/posts/65-readonly-transaction-extra-queries/)의 남은 문제가 이것이에요.

## [결론]

JDBC 커넥션은 autocommit, 접근 모드, 격리 수준 같은 세션 상태를 들고 풀에서 재사용됩니다. 그래서 Spring은 트랜잭션마다 상태를 바꾸고 되돌리고, 그 왕복이 트랜잭션당 다섯 문장이에요.

복제본 라우팅은 커넥션을 빌리는 순간의 readOnly 표시를 봅니다. `LazyConnectionDataSourceProxy`가 없으면 `@Transactional(readOnly = true)`는 표시가 서기 전에 커넥션을 빌려서 **마스터로 갑니다.** 라우팅이 제대로 붙어도 복제 지연 때문에 방금 쓴 값이 안 보일 수 있으니, 최근 쓰기 표시나 지연 폴백 같은 장치를 같이 둬야 해요.

## [참고 자료]

- MySQL 8.4 Reference Manual, [autocommit, Commit, and Rollback](https://dev.mysql.com/doc/refman/8.4/en/innodb-autocommit-commit-rollback.html)
- MySQL 8.4 Reference Manual, [SET TRANSACTION Statement](https://dev.mysql.com/doc/refman/8.4/en/set-transaction.html)
- MySQL 8.4 Reference Manual, [Optimizing InnoDB Read-Only Transactions](https://dev.mysql.com/doc/refman/8.4/en/innodb-performance-ro-txn.html)
- MySQL 8.4 Reference Manual, [Delayed Replication](https://dev.mysql.com/doc/refman/8.4/en/replication-delayed.html)
- MySQL 8.4 Reference Manual, [InnoDB Transaction Model](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-transaction-model.html)
- MySQL Connector/J, [Performance Extensions](https://dev.mysql.com/doc/connector-j/en/connector-j-connp-props-performance-extensions.html): `useLocalSessionState`, `useLocalTransactionState`, `readOnlyPropagatesToServer`
- [HikariCP README](https://github.com/brettwooldridge/HikariCP): `autoCommit`, `keepaliveTime`
- [LazyConnectionDataSourceProxy (Javadoc)](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/jdbc/datasource/LazyConnectionDataSourceProxy.html)
- [AbstractRoutingDataSource (Javadoc)](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/jdbc/datasource/lookup/AbstractRoutingDataSource.html)
- [MySQL의 트랜잭션과 격리 수준 이해하기](https://hstory0208.tistory.com/entry/MySQL%EC%9D%98-%ED%8A%B8%EB%9E%9C%EC%9E%AD%EC%85%98%EA%B3%BC-%EA%B2%A9%EB%A6%AC-%EC%88%98%EC%A4%80-%EC%9D%B4%ED%95%B4%ED%95%98%EA%B8%B0), [InnoDB 스토리지 엔진의 구조를 파헤쳐보자](https://hstory0208.tistory.com/entry/InnoDB-%EC%8A%A4%ED%86%A0%EB%A6%AC%EC%A7%80-%EC%97%94%EC%A7%84%EC%9D%98-%EA%B5%AC%EC%A1%B0)
