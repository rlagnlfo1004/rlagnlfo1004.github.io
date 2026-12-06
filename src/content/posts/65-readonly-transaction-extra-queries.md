---
title: "요청 300건에 쿼리 5,400건 (@Transactional(readOnly = true)가 붙이는 SQL 다섯 줄)"
description: "SELECT 3개짜리 API가 MySQL에 SQL 18개를 보냈습니다. readOnly 트랜잭션이 실제로 해 주는 일과 그 비용을 재고, 복제본 라우팅을 지키면서 부가 SQL만 걷어 낸 과정입니다."
date: 2026-12-06
project: "코리안쌤"
tags: ["Spring", "JPA", "트랜잭션", "MySQL", "HikariCP", "Grafana"]
---

## [배경 - API는 300 RPS인데 MySQL은 5,400 QPS]

<img src="/diagrams/65/qps-vs-rps.webp" alt="Grafana 패널: API 요청은 초당 300건으로 일정한데 MySQL Questions는 구간마다 5,400, 2,400, 3,900, 900으로 바뀐다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />
<p class="diagram-note">아래 초록 선이 API 요청 수, 위 노란 선이 MySQL이 받은 쿼리 수입니다. 네 구간 모두 API는 초당 300건으로 같은데, 첫 구간에서 MySQL은 초당 5,400건을 받았습니다.</p>

위 그래프의 네 구간은 **같은 API에 같은 부하**를 걸었습니다. 바꾼 것은 `@Transactional`을 어디에 어떻게 붙였는지뿐이에요. 첫 구간은 요청 1건마다 쿼리 18개가 나갔고, 마지막 구간은 3개가 나갔습니다.

코리안쌤 서버는 조회 서비스마다 클래스 레벨에 `@QueryTransactional`을 붙입니다. 안을 열어 보면 `@Transactional(readOnly = true)` 하나예요. 조회 서비스 클래스 116개가 이 표식을 달고 있고, `@Transactional(readOnly = true)`를 클래스에 직접 붙인 곳도 93개 있습니다. readOnly는 "붙이면 빨라지는 옵션"으로 알려져 있으니 습관처럼 붙여 왔어요.

그런데 싱가포르 인스턴스를 띄우면서 이 습관의 비용이 드러났습니다. 싱가포르 서버가 서울 마스터 DB까지 한 번 왕복하는 데 약 100ms가 걸립니다. 그러니 SQL 문장 하나가 곧 100ms예요. 홈 화면 API 하나가 트랜잭션을 15\~25개 연다는 것을 알게 된 뒤로, 트랜잭션 하나에 문장이 몇 개 붙는지를 정확히 세어 봐야 했습니다.

이 글의 수치는 운영 대시보드가 아니라 **같은 구성을 로컬에 재현해서 잰 값**입니다. 운영 지표는 공개할 수 없어서, 코리안쌤 운영 JDBC URL 옵션을 그대로 옮긴 실험용 앱을 만들고 Prometheus와 Grafana를 붙여 다시 측정했어요.

| 항목 | 값 |
| --- | --- |
| 앱 | Spring Boot 4.0.6, Hibernate 7.2, HikariCP 7.0 (풀 10) |
| DB | MySQL 8.0.45 (Docker, CPU 2개), Connector/J 9.7 |
| JDBC 옵션 | 코리안쌤 운영 URL 그대로 |
| OSIV | 꺼짐 (운영과 같음) |
| 측정 | performance_schema, general_log, Grafana, k6 |
| 데이터 | 강의 1만, 강사 500, 리뷰 20만 건 |

실험 대상은 강의 상세 API 하나입니다. 강의를 읽고, 강사를 읽고, 리뷰 수를 셉니다. **SELECT 3개면 끝나는 API**예요.

이 주제는 카카오페이 기술 블로그의 [JPA Transactional 잘 알고 쓰고 계신가요?](https://tech.kakaopay.com/post/jpa-transactional-bri/)가 먼저 다뤘습니다. 그 글에서는 피크 QPS 24K 중 `set_option`이 약 14K였다고 해요. readOnly가 해 주는 최적화는 [@Transactional(readOnly = true)는 항상 성능에 좋을까?](https://hstory0208.tistory.com/entry/TransactionalreadOnly-true%EB%8A%94-%EC%96%B4%EB%96%A4-%EC%B5%9C%EC%A0%81%ED%99%94%EA%B0%80-%EC%9D%B4%EB%A4%84%EC%A7%88%EA%B9%8C)이 정리해 두었습니다. 이 글은 두 글의 주장을 코리안쌤 구성에서 하나씩 재 보고, 복제본 라우팅이 있는 환경에서는 왜 카카오페이와 다른 해법을 골라야 했는지를 다룹니다.

배경 개념은 따로 실험해서 정리해 두었습니다. 이 글만으로 막히는 부분이 있으면 먼저 읽어 주세요.

| 개념 | 글 |
| --- | --- |
| 영속성 컨텍스트, 스냅샷, 변경 감지, flush 모드 | [readOnly는 Hibernate에게 무엇을 시키는가](/posts/66-jpa-persistence-context-flush/) |
| 전파 7가지, 물리·논리 트랜잭션, rollback-only | [전파 속성 7가지를 전부 돌려 봤습니다](/posts/67-spring-transaction-propagation/) |
| autocommit, 세션 상태, 커넥션 풀, 복제본 라우팅, 복제 지연 | [커넥션 하나에 붙은 상태들](/posts/68-jdbc-session-state-routing/) |
| MVCC, ReadView, undo, 격리 수준 | [InnoDB는 어떻게 생겼는가](/posts/44-mysql-innodb-internals/) |
| `@Transactional` 프록시와 자기 호출 | [Spring AOP는 왜 자기 호출에서 안 먹는가](/posts/46-spring-aop-proxy-internals/) |
| OSIV와 지연 로딩 | [목록 하나 부르는데 쿼리가 스물한 개](/posts/09-osiv-batchsize-fetchjoin-paging/) |

## [문제 상황 분석 - SELECT 하나에 붙는 다섯 문장]

### general log를 켜 보면

상세 API를 한 번 호출하고 MySQL `general_log`를 읽었습니다.

<img src="/diagrams/65/general-log-before.webp" alt="MySQL general log: 상세 API 1회에 SET SESSION TRANSACTION READ ONLY, SET autocommit=0, select, COMMIT, SET autocommit=1, SET SESSION TRANSACTION READ WRITE 가 세 번 반복된다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />
<p class="diagram-note">초록 줄이 실제 조회, 주황 줄이 트랜잭션 때문에 붙은 문장입니다. 18줄 중 3줄만 일을 합니다.</p>

SELECT 하나를 다섯 문장이 감싸고 있어요. 순서대로 보면 이렇습니다.

| # | 문장 | JDBC 호출 |
| --- | --- | --- |
| 1 | `SET SESSION TRANSACTION READ ONLY` | `setReadOnly(true)` |
| 2 | `SET autocommit=0` | `setAutoCommit(false)` |
| 3 | `select …` | 실제 조회 |
| 4 | `COMMIT` | `commit()` |
| 5 | `SET autocommit=1` | `setAutoCommit(true)` |
| 6 | `SET SESSION TRANSACTION READ WRITE` | `setReadOnly(false)` |

1번은 `DataSourceUtils.prepareConnectionForTransaction()`이, 2번은 `JpaTransactionManager.doBegin()`이 부릅니다. 5번과 6번은 커넥션을 풀에 돌려주기 전에 원래 상태로 되돌리는 호출이에요.

Spring은 트랜잭션을 시작할 때 커넥션의 상태를 바꾸고, 끝날 때 **바꾼 상태를 되돌립니다.** 커넥션은 풀에서 재사용되니까 다음 사람이 readOnly 커넥션을 받으면 안 되거든요. 세션 상태와 풀의 관계는 [커넥션 상태 글](/posts/68-jdbc-session-state-routing/)에서 자세히 다뤘습니다. 그래서 readOnly 트랜잭션은 열 때 2번, 닫을 때 3번, 합쳐서 문장 5개를 더 보냅니다. 카카오페이 글이 "6개의 쿼리가 더 날아간다"고 한 것과 같은 현상이에요. (그 글은 SELECT까지 포함해 6개로 셌습니다.)

### 트랜잭션이 세 개라서 18개

이 API는 서비스 세 개를 부릅니다. 서비스마다 클래스 레벨 readOnly가 붙어 있고 바깥에는 트랜잭션이 없어요. 그러면 **서비스 호출 하나가 트랜잭션 하나**가 됩니다.

<svg class="diagram" viewBox="0 0 720 300" role="img" aria-label="서비스마다 readOnly 트랜잭션을 열면 조회 3개에 문장 18개가 나가고, 트랜잭션 없이 readOnly 표시만 세우면 문장 3개만 나간다">
  <text x="0" y="16" font-size="13" font-weight="600" fill="var(--ink-2, #545A64)">같은 조회 세 개, 경계를 어떻게 두느냐에 따라 문장 수가 6배 차이 난다</text>
  <text x="0" y="50" font-size="11.5" font-weight="700" fill="var(--ink, #16181A)">서비스마다 readOnly</text>
  <text x="0" y="66" font-size="10.5" fill="var(--ink-3, #8B9099)">트랜잭션 3개 · 문장 18개</text>
  <rect x="150" y="36" width="180" height="96" rx="9" fill="var(--surface, #FAFAFB)" stroke="var(--rule, rgba(22,24,26,.09))" stroke-width="1.2"/>
  <rect x="345" y="36" width="180" height="96" rx="9" fill="var(--surface, #FAFAFB)" stroke="var(--rule, rgba(22,24,26,.09))" stroke-width="1.2"/>
  <rect x="540" y="36" width="180" height="96" rx="9" fill="var(--surface, #FAFAFB)" stroke="var(--rule, rgba(22,24,26,.09))" stroke-width="1.2"/>
  <text x="160" y="54" font-size="10.5" font-weight="700" fill="var(--ink-2, #545A64)">LessonQueryService</text>
  <text x="355" y="54" font-size="10.5" font-weight="700" fill="var(--ink-2, #545A64)">TeacherQueryService</text>
  <text x="550" y="54" font-size="10.5" font-weight="700" fill="var(--ink-2, #545A64)">ReviewQueryService</text>
  <text x="160" y="72" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-3, #8B9099)">SET READ ONLY · autocommit=0</text>
  <rect x="160" y="80" width="160" height="20" rx="5" fill="var(--clay-soft, #EAF2FE)" stroke="var(--clay, #3182F6)" stroke-width="1"/>
  <text x="240" y="94" font-size="10" font-family="var(--font-mono)" text-anchor="middle" font-weight="700" fill="var(--clay-text, #1B64DA)">select lesson</text>
  <text x="160" y="118" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-3, #8B9099)">COMMIT · autocommit=1 · READ WRITE</text>
  <text x="355" y="72" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-3, #8B9099)">SET READ ONLY · autocommit=0</text>
  <rect x="355" y="80" width="160" height="20" rx="5" fill="var(--clay-soft, #EAF2FE)" stroke="var(--clay, #3182F6)" stroke-width="1"/>
  <text x="435" y="94" font-size="10" font-family="var(--font-mono)" text-anchor="middle" font-weight="700" fill="var(--clay-text, #1B64DA)">select teacher</text>
  <text x="355" y="118" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-3, #8B9099)">COMMIT · autocommit=1 · READ WRITE</text>
  <text x="550" y="72" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-3, #8B9099)">SET READ ONLY · autocommit=0</text>
  <rect x="550" y="80" width="160" height="20" rx="5" fill="var(--clay-soft, #EAF2FE)" stroke="var(--clay, #3182F6)" stroke-width="1"/>
  <text x="630" y="94" font-size="10" font-family="var(--font-mono)" text-anchor="middle" font-weight="700" fill="var(--clay-text, #1B64DA)">count review</text>
  <text x="550" y="118" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-3, #8B9099)">COMMIT · autocommit=1 · READ WRITE</text>
  <line x1="0" y1="158" x2="720" y2="158" stroke="var(--rule-soft, rgba(22,24,26,.06))" stroke-width="1"/>
  <text x="0" y="196" font-size="11.5" font-weight="700" fill="var(--ink, #16181A)">readOnly + SUPPORTS</text>
  <text x="0" y="212" font-size="10.5" fill="var(--ink-3, #8B9099)">트랜잭션 0개 · 문장 3개</text>
  <rect x="150" y="178" width="570" height="96" rx="9" fill="none" stroke="var(--clay, #3182F6)" stroke-width="1.2" stroke-dasharray="5 4"/>
  <text x="160" y="196" font-size="10.5" font-weight="700" fill="var(--clay-text, #1B64DA)">@ReadOnlyQuery 경계: readOnly 표시만 서고 DB 트랜잭션은 열리지 않음</text>
  <rect x="160" y="214" width="160" height="20" rx="5" fill="var(--clay-soft, #EAF2FE)" stroke="var(--clay, #3182F6)" stroke-width="1"/>
  <text x="240" y="228" font-size="10" font-family="var(--font-mono)" text-anchor="middle" font-weight="700" fill="var(--clay-text, #1B64DA)">select lesson</text>
  <rect x="355" y="214" width="160" height="20" rx="5" fill="var(--clay-soft, #EAF2FE)" stroke="var(--clay, #3182F6)" stroke-width="1"/>
  <text x="435" y="228" font-size="10" font-family="var(--font-mono)" text-anchor="middle" font-weight="700" fill="var(--clay-text, #1B64DA)">select teacher</text>
  <rect x="550" y="214" width="160" height="20" rx="5" fill="var(--clay-soft, #EAF2FE)" stroke="var(--clay, #3182F6)" stroke-width="1"/>
  <text x="630" y="228" font-size="10" font-family="var(--font-mono)" text-anchor="middle" font-weight="700" fill="var(--clay-text, #1B64DA)">count review</text>
  <text x="160" y="258" font-size="10.5" fill="var(--ink-2, #545A64)">각 쿼리는 autocommit 으로 실행 · 커넥션은 첫 쿼리에서 빌려 경계가 끝날 때 반납</text>
</svg>
<p class="diagram-note">위가 처음 구조, 아래가 바꾼 구조입니다. 조회 세 개는 그대로이고 감싸는 문장만 사라졌습니다.</p>

코리안쌤 실제 코드에서는 이 곱셈이 더 큽니다. 홈 화면 API는 회원 프로필, 웰컴 포인트, 학습 위치, 최근 코스, 챕터 카드, 시간표를 각각 다른 서비스에서 읽어요. 서비스 호출마다 트랜잭션이 하나씩 열려서 **요청 1건에 15\~25개**가 됩니다. 트랜잭션마다 5문장이면 부가 문장만 75\~125개예요. 인증이 필요한 모든 요청이 지나가는 세션 검증 필터도 단건 조회 하나에 readOnly 트랜잭션을 열고 있었습니다.

### MySQL이 받는 쿼리의 3분의 2가 `set_option`

Grafana에서 MySQL 명령 종류를 나눠 보면 더 잘 보입니다.

<img src="/diagrams/65/mysql-commands.webp" alt="Grafana 패널: 명령 종류별 초당 처리량. 첫 구간에서 set_option이 약 3,600으로 가장 크고 select와 commit은 900씩이다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

<img src="/diagrams/65/set-option-ratio.webp" alt="Grafana 패널: 전체 쿼리 중 set_option 비율. 구간별로 67%, 50%, 62%, 0%" loading="lazy" style="width:100%;height:auto;border-radius:8px" />
<p class="diagram-note">첫 구간에서 MySQL이 받은 쿼리의 67%가 <code>set_option</code>(<code>SET autocommit</code>, <code>SET SESSION TRANSACTION</code>)입니다.</p>

`Com_set_option`이 초당 3,583건, `Com_select`가 896건이었어요. **MySQL은 조회 1건을 처리할 때마다 SET 문 4건과 COMMIT 1건을 같이 처리**하고 있었습니다. 카카오페이 글에서 피크 QPS 24K 중 `set_option`이 14K(58%)였다고 한 것과 비율이 거의 같아요.

### 운영 JDBC 옵션이 막아 주지 않을까

코리안쌤 운영 JDBC URL에는 `useLocalSessionState=true`와 `useLocalTransactionState=true`가 이미 켜져 있습니다. Connector/J가 세션 상태를 로컬에 기억해서, 이미 같은 값이면 SET 문을 보내지 않는 옵션이에요. 그래서 옵션을 끈 URL과 운영 URL로 각각 재 봤습니다.

| 구성 | 기본 URL | 운영 URL 옵션 |
| --- | --- | --- |
| 서비스마다 readOnly (트랜잭션 3개) | 18 | **18** |
| 바깥 readOnly 하나 | 8 | 8 |
| 캐시 히트라 쿼리 없는 readOnly 트랜잭션 | 5 | **4** |

요청 1건당 MySQL이 받은 문장 수입니다. 대부분 그대로예요. 이 옵션들은 **값이 이미 같을 때만** 문장을 생략합니다. 그런데 Spring은 트랜잭션마다 autocommit을 `true → false → true`로, readOnly를 `false → true → false`로 실제로 바꾸니까 생략할 기회가 없어요.

줄어든 경우는 하나뿐이었습니다. 트랜잭션 안에서 쿼리를 하나도 실행하지 않으면 서버 쪽에 진행 중인 트랜잭션이 없으니 `useLocalTransactionState`가 `COMMIT`을 생략해요. 캐시 히트가 그런 경우입니다. 실제로 코리안쌤의 챕터 조회는 Caffeine 캐시를 거치는데, 이 캐시를 부르는 서비스 메서드에 readOnly 트랜잭션이 걸려 있어서 **캐시 히트에도 SET 문 4개가 DB까지 갑니다.**

### `findById`는 이미 트랜잭션 안에 있다

서비스 트랜잭션을 지우면 될까요? 서비스의 `@Transactional`만 지우고 Repository의 `findById`를 그대로 부르는 변형도 재 봤습니다. **13개**가 나왔어요.

```
4.00  SET `autocommit` = ?
2.00  SET SESSION TRANSACTION READ ONLY
2.00  COMMIT
2.00  SET SESSION TRANSACTION READ WRITE
1.00  SELECT ... FROM `lesson` ...
1.00  SELECT ... FROM `teacher` ...
1.00  SELECT COUNT ( * ) FROM `review` ...
```

`findById`는 `SimpleJpaRepository`의 메서드이고, 이 클래스에는 클래스 레벨로 `@Transactional(readOnly = true)`가 붙어 있습니다. 서비스 트랜잭션을 걷어 내도 `findById` 두 번이 각자 트랜잭션을 열어요. `@Query`로 직접 선언한 리뷰 수 조회만 트랜잭션 없이 나갔습니다. 카카오페이도 트래픽이 많은 Repository 두 곳의 `findById`를 직접 오버라이드했다고 해요.

## [문제 상황 분석 - 그래서 readOnly는 무엇을 해 주는가]

비용은 확인했습니다. 그러면 readOnly를 붙여서 얻는 것은 무엇일까요? 흔히 말하는 효과를 세 갈래로 나눠 하나씩 확인했어요.

### 1. Hibernate: 변경 감지와 flush를 하지 않는다

readOnly 트랜잭션이 시작되면 Spring의 `HibernateJpaDialect`가 세션의 flush 모드를 `MANUAL`로 바꾸고 `setDefaultReadOnly(true)`를 겁니다. 읽은 엔티티의 스냅샷을 만들지 않고, 커밋 때 변경 감지도 하지 않아요.

조회한 엔티티의 제목을 실수로 바꾸는 메서드를 두 가지로 만들어 확인했습니다.

| 메서드 | 요청당 문장 | UPDATE |
| --- | --- | --- |
| `@Transactional` + 엔티티 수정 | 5 | **나감** |
| `readOnly = true` + 엔티티 수정 | 6 | 안 나감 |

readOnly 쪽은 UPDATE가 나가지 않았어요([영속성 컨텍스트 글](/posts/66-jpa-persistence-context-flush/)에서 flush 모드별로 다시 확인했습니다). 문장 수는 오히려 하나 많은데, `SET SESSION TRANSACTION` 두 줄이 붙고 UPDATE 한 줄이 빠졌기 때문입니다. 실수로 엔티티를 바꿔도 저장되지 않으니 **안전장치로서는 확실히 동작**합니다. 스냅샷을 만들지 않아서 엔티티를 많이 읽을 때 메모리도 아낄 수 있어요. 다만 이 효과는 JPA 세션 안에서 일어나는 일이라 DB 문장 수와는 관계가 없습니다.

### 2. MySQL: 트랜잭션 ID를 받지 않는다?

`SET SESSION TRANSACTION READ ONLY`를 보내면 InnoDB가 이 트랜잭션에 트랜잭션 ID를 발급하지 않아서 MVCC 비용이 준다고 알려져 있습니다. 직접 `information_schema.innodb_trx`를 확인했어요.

<img src="/diagrams/65/innodb-trx.webp" alt="innodb_trx 결과: READ ONLY 트랜잭션과 일반 트랜잭션 모두 SELECT만 했을 때는 같은 큰 임시 trx_id를 받고, UPDATE를 하면 1915 같은 실제 trx_id를 받는다. READ ONLY 트랜잭션에서 UPDATE를 하면 ERROR 1792" loading="lazy" style="width:100%;height:auto;border-radius:8px" />
<p class="diagram-note">MySQL 8.0.45. 1번과 2번의 <code>trx_id</code>가 같은 형태의 큰 값(임시 ID)입니다. 실제 ID(1915)는 3번처럼 쓰기를 해야 발급됩니다.</p>

결과는 예상과 달랐습니다. **READ ONLY를 선언하지 않은 일반 트랜잭션도 SELECT만 하면 실제 트랜잭션 ID를 받지 않았어요.** InnoDB는 쓰기나 잠금 읽기(`SELECT … FOR UPDATE`)가 일어나기 전까지 실제 트랜잭션 ID를 발급하지 않습니다. MySQL 매뉴얼의 *Optimizing InnoDB Read-Only Transactions*가 설명하는 동작이고, 3번처럼 UPDATE를 하자 그때 ID 1915가 붙었어요. 그래서 "readOnly여야 트랜잭션 ID를 아낀다"는 설명은 MySQL 8에서는 거의 차이가 없어요. 트랜잭션 ID가 MVCC에서 어떻게 쓰이는지는 [InnoDB 글의 MVCC 부분](/posts/44-mysql-innodb-internals/)에 있습니다.

READ ONLY 선언이 확실하게 해 주는 일은 4번입니다. 읽기 전용 트랜잭션 안에서 쓰기를 시도하면 `ERROR 1792`로 막아요. 이것도 성능보다는 **안전장치**에 가깝습니다.

### 3. 라우팅: 복제본으로 보내는 표시

코리안쌤에는 세 번째 효과가 있습니다. 마스터/복제본 라우팅이에요.

```java
public class RoutingDataSource extends AbstractRoutingDataSource {
    @Override
    protected Object determineCurrentLookupKey() {
        // (복제 지연 폴백 · 최근 쓰기 표시 검사는 생략)
        if (TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            return DataSourceNode.SLAVE;
        }
        return DataSourceNode.MASTER;
    }
}
```

라우팅 기준은 오직 readOnly 표시입니다. 싱가포르 인스턴스는 조회를 싱가포르 복제본으로 보내고, 쓰기만 서울 마스터로 보내요. 여기서 readOnly를 지우면 **조회가 전부 서울 마스터로 갑니다.** 왕복 100ms짜리 경로로요.

카카오페이가 고른 해법 중 하나는 단건 조회에서 트랜잭션을 아예 지우는 것이었습니다. 그 글에서도 실시간 서비스의 읽기 DataSource가 마스터를 바라본다고 밝히고 있어요. 그 환경에서는 readOnly를 지워도 잃는 것이 없습니다. 코리안쌤은 사정이 달라서, **트랜잭션은 지우되 readOnly 표시는 남겨야** 했어요.

### 정리하면

| readOnly의 효과 | 확인 결과 | DB 부하와 관계 |
| --- | --- | --- |
| flush · 변경 감지 · 스냅샷 생략 | UPDATE가 나가지 않음 | 없음 (JPA 내부) |
| MySQL 트랜잭션 ID 생략 | 일반 트랜잭션도 SELECT만 하면 ID 없음 | 거의 없음 |
| 쓰기 차단 | `ERROR 1792` | 없음 (안전장치) |
| 복제본 라우팅 | 표시가 서야 복제본으로 감 | **큼** (싱가포르) |
| 대가: 트랜잭션당 부가 문장 | **5개** (커밋 생략 시 4개) | **큼** |

얻는 것 중 DB 부하를 줄이는 것은 라우팅 하나뿐이고, 잃는 것은 트랜잭션마다 왕복 5번입니다. 그렇다면 **트랜잭션은 열지 않고 readOnly 표시만 세우는 방법**이 필요했어요.

## [해결 방법 - 트랜잭션은 열지 않고 readOnly 표시만 세우기]

### 후보를 전부 재 봤습니다

먼저 흔히 쓰는 방법들을 같은 API로 재 봤습니다. 숫자는 요청 1건당 MySQL이 받은 문장 수예요.

| 방법 | 문장 수 | 문제 |
| --- | --- | --- |
| 처음 구조 (서비스마다 readOnly) | 18 | |
| 바깥 Facade에 readOnly 하나 | 8 | 트랜잭션 하나만큼은 그대로 |
| 서비스 트랜잭션 제거 | 13 | `findById`가 자체 트랜잭션을 연다 |
| 트랜잭션 완전 제거 | **3** | readOnly 표시가 사라져 **복제본 라우팅이 깨진다** |
| `auto-commit: false` | 12 | 트랜잭션 없는 조회가 3 → **6** |
| `readOnlyPropagatesToServer=false` | 12 | MySQL의 쓰기 차단(1792)을 잃는다 |
| `LazyConnectionDataSourceProxy` | 18 | 쿼리 없는 트랜잭션만 줄어든다 |
| **readOnly + `SUPPORTS`** | **3** | 라우팅 유지 |

몇 가지는 설명이 필요합니다.

**`auto-commit: false`.** Hikari의 `auto-commit: false`와 Hibernate의 `provider_disables_autocommit: true`를 같이 켜는 방법입니다. 풀에서 커넥션을 꺼낼 때부터 autocommit을 꺼 두면 `SET autocommit` 두 줄이 사라집니다. 그런데 트랜잭션 없이 실행된 조회는 커넥션이 반납될 때 Hikari가 `ROLLBACK`을 보내요. autocommit이 꺼진 커넥션에 끝나지 않은 트랜잭션이 남아 있으니까요. 트랜잭션을 줄이려는 목적과 반대로 갑니다. 카카오페이도 이 설정을 검토했지만, 그러면 단건 쓰기에도 트랜잭션이 필요해진다는 이유로 접었다고 해요.

**`LazyConnectionDataSourceProxy`.** 코리안쌤은 라우팅 때문에 이미 이 프록시를 씁니다. 이 프록시가 없으면 readOnly 트랜잭션도 마스터로 가는데, 그 실험은 [커넥션 상태 글](/posts/68-jdbc-session-state-routing/)에 있어요. 실제 커넥션을 첫 쿼리 시점까지 미루고, 그 사이의 `setAutoCommit`·`setReadOnly` 호출을 기억만 해 둬요. 쿼리를 하나도 안 하는 트랜잭션이면 SET 문도 나가지 않습니다(캐시 히트 4 → 0). 하지만 쿼리를 하나라도 실행하면 기억해 둔 설정을 그대로 적용하니 문장 수는 같아요.

### readOnly + SUPPORTS: 표시는 서고 트랜잭션은 열리지 않는다

`Propagation.SUPPORTS`는 "바깥에 트랜잭션이 있으면 참여하고, 없으면 트랜잭션 없이 실행"하는 전파 속성입니다. 다른 전파 속성 6개와 함께 [전파 글](/posts/67-spring-transaction-propagation/)에서 모두 실행해 봤어요. 여기에 `readOnly = true`를 같이 주면 재미있는 일이 생겨요.

Spring의 트랜잭션 동기화 기본값은 `SYNCHRONIZATION_ALWAYS`입니다. 실제 트랜잭션이 없는 SUPPORTS 경계에서도 동기화는 켜지고, 이때 **readOnly 표시도 같이 섭니다.** 실험용 앱에서 확인한 값이에요.

```json
{"title":"lesson-7","teacher":"teacher-8","reviews":20,
 "readOnlyFlag":true, "actualTx":false}
```

`isCurrentTransactionReadOnly()`는 `true`이고 `isActualTransactionActive()`는 `false`입니다. 라우팅은 복제본을 고르고, DB에는 트랜잭션 문장이 하나도 가지 않아요.

<img src="/diagrams/65/general-log-after.webp" alt="MySQL general log: readOnly + SUPPORTS 경계에서는 select 세 줄만 나간다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />
<p class="diagram-note">같은 API, 같은 조회 세 개. 앞뒤의 SET 문과 COMMIT이 사라졌습니다.</p>

코리안쌤에서는 이것을 `@ReadOnlyQuery`라는 표식으로 만들었습니다.

```java
@Target({ElementType.TYPE, ElementType.METHOD})
@Retention(RetentionPolicy.RUNTIME)
@Transactional(readOnly = true, propagation = Propagation.SUPPORTS)
public @interface ReadOnlyQuery {
}
```

### 아무 데나 붙이면 안 되는 이유

트랜잭션이 없다는 것은 트랜잭션이 보장하던 것도 없다는 뜻입니다. 그래서 사용 기준을 코드 컨벤션에 적어 두었어요.

1. **쿼리 사이의 일관성이 필요 없는 단건·단순 조회에만 씁니다.** 쿼리마다 autocommit이라 첫 쿼리와 두 번째 쿼리 사이에 다른 트랜잭션이 커밋한 값이 보일 수 있어요. 포인트, 결제, 진도 판정, 챕터 해금처럼 여러 행을 함께 읽어 판정하는 조회는 계속 `@QueryTransactional`을 씁니다.
2. **Spring Data 선언 쿼리로만 읽습니다.** 같은 SUPPORTS 경계 안에서 `findById`를 부르면 `SimpleJpaRepository`가 자체 트랜잭션을 열어서 **13개로 돌아갑니다.** 실험에서도 그대로 나왔어요. 파생 쿼리나 `@Query`를 씁니다.
3. **첫 조회 뒤에 외부 I/O를 두지 않습니다.** SUPPORTS 경계에서도 EntityManager는 경계 하나에 묶여서, 커넥션을 첫 쿼리에서 빌려 경계가 끝날 때 돌려줘요. 그 사이에 외부 API를 부르면 [트랜잭션 안에서 외부 API를 부를 때](/posts/10-transactional-external-call/)와 같은 커넥션 점유 문제가 생깁니다.
4. **readOnly가 아닌 SUPPORTS 경계 안에서는 부르지 않습니다.** 바깥 경계가 먼저 동기화를 잡아서, 안쪽의 readOnly 표시가 서지 않아요. 조회가 마스터로 갑니다.
5. **엔티티를 바꿔도 저장되지 않습니다.** flush 모드가 `MANUAL`이고 트랜잭션도 없으니 커밋 자체가 없어요. 바꾼 값이 저장되기를 기대하는 코드에는 쓰지 않습니다.

이 표식이 붙은 메서드가 정말 readOnly SUPPORTS로 읽히는지, 경계가 끝날 때 커넥션을 몇 번 반납하는지, 경계 안에서 바꾼 엔티티가 저장되지 않는지는 테스트로 고정해 두었습니다. 프록시 동작은 [Spring AOP 프록시 글](/posts/46-spring-aop-proxy-internals/)에서 다룬 것처럼 내부 호출에서는 적용되지 않으니, 그것도 같이 확인해야 해요.

### 어디에 먼저 붙였나

호출 빈도가 가장 높은 곳부터 붙였습니다.

1. **세션 검증 필터의 조회.** 인증이 필요한 모든 요청이 거칩니다. 요청마다 문장 6개가 1개로 줄어요.
2. **홈 화면의 시간표 완료 판정.** 존재 여부만 확인하는 조회 세 건입니다.

## [성과 - 개선 전후 비교]

### 같은 300 RPS에서 MySQL이 받은 쿼리

<img src="/diagrams/65/dashboard-steady.webp" alt="Grafana 대시보드 전체: 300 RPS 고정 부하에서 네 구간의 MySQL QPS, 요청당 쿼리 수, 명령 종류, p99 응답 시간, set_option 비율" loading="lazy" style="width:100%;height:auto;border-radius:8px" />
<p class="diagram-note">k6로 초당 300건을 2분씩 걸었습니다. 하늘색 구간이 차례로 A(서비스마다 readOnly), B(바깥 readOnly 하나), C(서비스 트랜잭션 제거), D(트랜잭션 없음)입니다.</p>

| 구간 | 요청당 문장 | MySQL QPS | `set_option` /s | `commit` /s | p95 응답 |
| --- | --- | --- | --- | --- | --- |
| A 서비스마다 readOnly | 18 | **5,378** | 3,583 | 895 | 3.36ms |
| B 바깥 readOnly 하나 | 8 | 2,403 | 1,200 | 299 | 3.15ms |
| C 서비스 트랜잭션 제거 | 13 | 3,902 | 2,400 | 599 | 3.00ms |
| D 트랜잭션 없음 | 3 | **903** | 0 | 0 | 4.17ms |

같은 트래픽에서 **MySQL이 받는 쿼리가 6분의 1로 줄었습니다.** readOnly + SUPPORTS(`@ReadOnlyQuery`)는 요청당 문장 수가 D와 같은 3개예요.

p95 응답 시간은 모든 구간이 3\~4ms로 거의 같습니다. 로컬은 DB 왕복이 0.2ms 정도라 문장 15개가 더 나가도 3ms 안에 끝나거든요. **부하가 낮고 DB가 가까우면 이 문제는 응답 시간에 드러나지 않습니다.** DB의 QPS 그래프에서만 보여요. 그래서 눈치채기 어렵습니다.

### DB가 한계일 때 처리량

DB에 여유가 없으면 이야기가 달라집니다. 가상 사용자 64명이 쉬지 않고 요청하도록 40초씩 걸었어요.

<img src="/diagrams/65/max-throughput.webp" alt="Grafana 패널: 최대 부하 구간에서 MySQL QPS는 A 약 31K, B 약 26K, D 약 21K인데 API 처리량은 A가 가장 낮다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

| 구간 | API 처리량 | p99 | MySQL이 처리한 문장 |
| --- | --- | --- | --- |
| A 서비스마다 readOnly | 1,740 RPS | 122.9ms | 약 31,000 /s |
| B 바깥 readOnly 하나 | 3,298 RPS | 44.5ms | 약 26,000 /s |
| D 트랜잭션 없음 | **7,096 RPS** | **34.1ms** | 약 21,000 /s |

MySQL은 A에서 가장 바빴는데 API는 가장 적게 처리했습니다. CPU 2개짜리 MySQL이 초당 3만 문장 근처에서 포화됐고, A는 그 3만 개 중 6분의 5를 SET과 COMMIT에 썼어요. 트랜잭션 문장을 걷어 내자 **같은 DB로 4.1배를 처리**했습니다. 카카오페이가 측정한 2\~3배보다 큰 이유는 요청 1건이 트랜잭션 3개를 열었기 때문이에요. k6, 앱, MySQL을 노트북 한 대에서 돌렸으니 절댓값보다는 비율로 봐 주세요.

### DB 왕복이 100ms일 때

마지막으로 싱가포르 인스턴스의 상황을 재현했습니다. toxiproxy를 앱과 MySQL 사이에 두고 응답마다 100ms 지연을 넣었어요. Hikari의 `aliveBypassWindowMs`는 싱가포르 설정과 같은 10초로 두었습니다.

<img src="/diagrams/65/rtt-100ms.webp" alt="DB 왕복 100ms에서 API 응답 시간: A 1882ms, B 850ms, C 1368ms, D 325ms, readOnly+SUPPORTS 325ms, 캐시 히트 readOnly 트랜잭션 417ms" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

응답 시간이 문장 수 × 100ms에 거의 그대로 맞습니다. 처음 구조(A)는 **1.9초**, readOnly + SUPPORTS(g)는 **0.33초**예요. 쿼리가 하나도 없는 캐시 히트(e)도 readOnly 트랜잭션 때문에 0.4초가 걸렸습니다.

이 실험은 모든 조회가 마스터로 가는 경우입니다. 싱가포르에서 readOnly 조회는 대부분 가까운 복제본으로 가니, 실제로 100ms를 무는 것은 마스터로 가는 경로예요. 쓰기 직후의 조회, 복제 지연 폴백, 인증 흐름이 그렇습니다. 그래도 **SQL 문장 수가 곧 지연 시간**이라는 사실은 같아요.

## [남은 문제]

홈 화면은 아직 트랜잭션을 여러 개 엽니다. 하위 서비스 대부분이 `@QueryTransactional`(REQUIRED)이라, 바깥 경계를 `@ReadOnlyQuery`로 바꿔도 각자 트랜잭션을 열어요. 게다가 홈에서 매번 부르는 웰컴 포인트 조회는 마스터에서 읽으려고 readOnly가 아닌 트랜잭션을 엽니다. 그 커밋 뒤에 회원에게 최근 쓰기 표시가 남아서, 같은 요청의 나머지 조회도 마스터로 가요. 이 조회를 쓰기 트랜잭션 없이 마스터로 보내는 방법이 다음 과제입니다.

## [결론]

`@Transactional(readOnly = true)`는 MySQL에서 **트랜잭션 하나에 문장 5개**를 더 보냅니다. 서비스마다 붙이면 SELECT 3개짜리 API가 18개를 보내고, 같은 300 RPS에서 MySQL QPS가 900에서 5,400으로 늘어요.

readOnly가 주는 이점 중 MySQL 8에서 DB 부하를 줄이는 것은 거의 없었습니다. 변경 감지 생략과 쓰기 차단은 안전장치이고, 트랜잭션 ID는 일반 트랜잭션도 SELECT만 하면 받지 않아요. 코리안쌤에서 readOnly가 꼭 필요한 이유는 **복제본 라우팅 표시**였습니다.

그래서 트랜잭션을 지우는 대신 `readOnly + SUPPORTS`로 표시만 남겼습니다. 문장 수는 18개에서 3개로, 최대 처리량은 4.1배로, DB 왕복 100ms 환경의 응답은 1.9초에서 0.33초로 바뀌었어요. 그 대가로 쿼리 사이의 일관성이 없어지니, 붙일 곳은 단건·단순 조회로 한정했습니다.

## [참고 자료]

- 카카오페이 기술 블로그, [JPA Transactional 잘 알고 쓰고 계신가요?](https://tech.kakaopay.com/post/jpa-transactional-bri/) (부하 테스트 도구는 [카카오페이 성테존 소개](https://tech.kakaopay.com/post/perftest_zone/))
- [@Transactional(readOnly = true)는 항상 성능에 좋을까?](https://hstory0208.tistory.com/entry/TransactionalreadOnly-true%EB%8A%94-%EC%96%B4%EB%96%A4-%EC%B5%9C%EC%A0%81%ED%99%94%EA%B0%80-%EC%9D%B4%EB%A4%84%EC%A7%88%EA%B9%8C)
- [Spring Data JPA, Transactionality](https://docs.spring.io/spring-data/jpa/reference/jpa/transactions.html): `SimpleJpaRepository`의 기본 readOnly 트랜잭션
- [Spring Framework, Transaction Propagation](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/tx-propagation.html)
- MySQL 8.4 Reference Manual, [Optimizing InnoDB Read-Only Transactions](https://dev.mysql.com/doc/refman/8.4/en/innodb-performance-ro-txn.html)
- MySQL 8.4 Reference Manual, [InnoDB Transaction Model](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-transaction-model.html), [Phantom Rows](https://dev.mysql.com/doc/refman/8.4/en/innodb-next-key-locking.html)
- MySQL 8.4 Reference Manual, [The General Query Log](https://dev.mysql.com/doc/refman/8.4/en/query-log.html)
- MySQL Connector/J, [Performance Extensions](https://dev.mysql.com/doc/connector-j/en/connector-j-connp-props-performance-extensions.html)
