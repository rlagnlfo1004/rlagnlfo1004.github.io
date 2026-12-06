---
title: "readOnly는 Hibernate에게 무엇을 시키는가 (1차 캐시, 스냅샷, 변경 감지, flush 모드)"
description: "영속성 컨텍스트가 엔티티를 어떻게 들고 있는지, 언제 UPDATE를 만드는지, readOnly가 그중 무엇을 끄는지 general log와 세션 내부 상태로 확인했습니다."
date: 2026-12-06
project: "공통"
tags: ["JPA", "Hibernate", "영속성 컨텍스트", "Spring", "트랜잭션"]
---

## [배경 - "readOnly면 스냅샷을 안 만들어서 빠르다"]

[요청 300건에 쿼리 5,400건](/posts/65-readonly-transaction-extra-queries/)을 쓰면서 readOnly가 해 주는 일을 세 갈래로 나눴습니다. Hibernate, MySQL, 라우팅이에요. 이 글은 그중 Hibernate 쪽을 자세히 봅니다.

`@Transactional(readOnly = true)`를 설명하는 글은 대부분 이렇게 말합니다. "flush 모드가 MANUAL이 되고, 스냅샷을 만들지 않으니 메모리와 변경 감지 비용을 아낀다." 틀린 말은 아니에요. 그런데 이 문장을 이해하려면 영속성 컨텍스트, 스냅샷, 변경 감지, flush라는 단어를 먼저 알아야 합니다. 그리고 "아낀다"가 얼마인지는 아무도 재지 않았어요.

그래서 실험용 앱에서 Hibernate 세션 내부를 직접 들여다봤습니다. 실험 환경은 65번 글과 같아요(Spring Boot 4.0.6, Hibernate 7.2.12, MySQL 8.0.45, 강의 1만 건). 각 실험에서 `SessionImplementor`를 꺼내 flush 모드, 기본 읽기 전용 여부, 엔티티마다 붙는 `EntityEntry`의 스냅샷 보관 여부를 응답으로 돌려받았습니다.

## [개념 - 영속성 컨텍스트는 엔티티 장부다]

### 장부에 적히는 것

`EntityManager`는 안에 **영속성 컨텍스트**를 하나 들고 있습니다. Hibernate에서는 `Session`이 곧 `EntityManager`이고, 그 안의 `PersistenceContext`가 이 장부예요. 엔티티를 DB에서 읽으면 장부에 두 가지를 적습니다.

| 적는 것 | 내용 | 쓰임 |
| --- | --- | --- |
| 엔티티 인스턴스 | `(타입, id)` → 객체 | 같은 id를 다시 찾으면 이 객체를 준다 (1차 캐시) |
| `EntityEntry` | 상태, 그리고 **읽었을 때의 값 배열**(loaded state) | flush 때 지금 값과 비교한다 (변경 감지) |

두 번째의 "읽었을 때의 값 배열"을 흔히 **스냅샷**이라고 부릅니다. Hibernate 소스에서는 `loadedState`예요.

### Spring에서 장부의 수명

Spring에서 이 장부는 기본적으로 **트랜잭션 하나 동안** 살아 있습니다. 트랜잭션이 시작되면 `EntityManager`가 만들어져 스레드에 묶이고, 트랜잭션이 끝나면 닫혀요. OSIV를 켜면 요청 전체로 늘어나는데, 그 이야기는 [OSIV와 지연 로딩 글](/posts/09-osiv-batchsize-fetchjoin-paging/)에 있습니다. 이 실험은 OSIV를 끈 상태입니다.

### 1차 캐시: em.find와 JPQL은 다르게 동작한다

같은 트랜잭션에서 `em.find()`로 같은 강의를 두 번 읽고, 이어서 JPQL(`select l from Lesson l where l.id = :id`)로 두 번 더 읽었습니다. 그리고 같은 강의를 서로 다른 트랜잭션에서 한 번씩 읽었어요.

<img src="/diagrams/66/general-log-first-level-cache.webp" alt="general log: 같은 트랜잭션에서 em.find 두 번과 JPQL 두 번을 하면 select 가 세 번 나가고, 트랜잭션 두 개에서 find 를 하면 select 가 두 번 나간다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

| 경우 | 나간 SELECT | 돌려받은 객체 |
| --- | --- | --- |
| 같은 트랜잭션, `em.find` 두 번 | 1번 | 같은 객체 |
| 같은 트랜잭션, JPQL 두 번 | 2번 | **같은 객체** (find로 받은 것과도 같음) |
| 트랜잭션 두 개, `em.find` 한 번씩 | 2번 | 다른 객체 |

`em.find`는 장부를 먼저 봅니다. 장부에 있으면 DB에 가지 않아요. **JPQL은 장부를 보지 않고 항상 DB에 쿼리를 보냅니다.** 결과를 받은 뒤에야 장부와 맞춰 보고, 이미 있는 id면 새 객체 대신 장부의 객체를 돌려줘요. 그래서 쿼리는 나가는데 객체는 같습니다. 1차 캐시는 "쿼리를 줄여 주는 캐시"라기보다 **"같은 행은 같은 객체"를 보장하는 장치**에 가깝습니다.

트랜잭션이 다르면 장부도 다르니 캐시가 공유되지 않아요. 65번 글의 처음 구조처럼 서비스마다 트랜잭션을 따로 열면 1차 캐시는 사실상 쓰이지 않습니다.

## [개념 - 변경 감지와 flush]

### 변경 감지: 스냅샷과 지금 값을 비교한다

엔티티 필드를 바꾸고 `save()`를 부르지 않아도 UPDATE가 나가는 이유가 변경 감지입니다. flush가 일어나면 Hibernate가 장부의 엔티티를 하나씩 돌면서 지금 값과 스냅샷을 비교해요. 다르면 UPDATE를 만듭니다.

아래 로그의 [1]에서 강의 제목만 바꿨는데 UPDATE는 `level`, `teacher_id`, `title`을 모두 씁니다. Hibernate는 기본으로 모든 컬럼을 갱신하는 UPDATE 문 하나를 미리 만들어 두고 재사용하기 때문이에요. 바뀐 컬럼만 쓰려면 `@DynamicUpdate`를 붙입니다.

### flush는 "DB에 보내는 시점"이다

flush는 장부에 쌓인 변경을 SQL로 만들어 DB에 보내는 일입니다. 커밋과는 다른 일이에요. flush로 보낸 SQL도 커밋 전에는 롤백될 수 있습니다. 언제 flush할지는 flush 모드가 정합니다.

| flush 모드 | 정의한 곳 | flush 시점 |
| --- | --- | --- |
| `AUTO` (기본) | JPA 표준 | 커밋 직전, 그리고 **바뀐 엔티티와 관련된 쿼리를 실행하기 직전** |
| `COMMIT` | JPA 표준 | 커밋 직전에만 |
| `MANUAL` | Hibernate | `flush()`를 직접 부를 때만 |
| `ALWAYS` | Hibernate | 모든 쿼리 직전 |

`AUTO`가 쿼리 직전에도 flush하는 이유는 정합성입니다. 메모리에서 제목을 바꿔 놓고 "제목이 X인 강의 수"를 JPQL로 세면, flush하지 않았을 때 DB는 바뀐 제목을 모르니 틀린 답을 줘요.

같은 코드를 세 가지 설정으로 돌렸습니다. 강의 하나의 제목을 `changed-44`로 바꾸고, 곧바로 JPQL로 그 제목인 강의 수를 셉니다. 데이터를 남기지 않으려고 끝에서 롤백했어요.

<img src="/diagrams/66/general-log-flush-mode.webp" alt="general log: flush AUTO 에서는 count 쿼리 전에 update 가 나가고, COMMIT 모드와 readOnly 에서는 update 가 나가지 않는다" loading="lazy" style="width:100%;height:auto;border-radius:8px" />

| 설정 | count 전에 UPDATE | count 결과 | 세션 상태 |
| --- | --- | --- | --- |
| [1] `@Transactional` | **나감** | 1 | `AUTO` |
| [2] [1] + `em.setFlushMode(COMMIT)` | 안 나감 | 0 | `COMMIT` |
| [3] `@Transactional(readOnly = true)` | 안 나감 | 0 | `MANUAL`, 엔티티 읽기 전용 |

[2]와 [3]은 count가 0이에요. 메모리에서는 제목을 바꿨는데 같은 트랜잭션의 쿼리는 바뀐 값을 보지 못합니다. [2]는 커밋했다면 그때 UPDATE가 나갔겠지만, [3]은 커밋해도 나가지 않습니다.

## [readOnly가 Hibernate 세션에 하는 일]

### 세션 상태를 직접 열어 봤습니다

readOnly 트랜잭션이 시작되면 Spring의 `HibernateJpaDialect`가 세션에 두 가지를 겁니다. flush 모드를 `MANUAL`로 바꾸고, `setDefaultReadOnly(true)`로 이후 읽는 엔티티를 읽기 전용으로 만들어요. 강의 1만 건을 읽고 첫 엔티티의 `EntityEntry`를 확인했습니다.

| 경계 | 실제 트랜잭션 | flush 모드 | 기본 읽기 전용 | 엔티티 읽기 전용 | 스냅샷 보관 |
| --- | --- | --- | --- | --- | --- |
| `@Transactional` | O | `AUTO` | X | X | **O** |
| `@Transactional(readOnly = true)` | O | `MANUAL` | O | O | **X** |
| `readOnly = true` + `SUPPORTS` | X | `MANUAL` | **X** | X | O |
| 아무 표시 없음 | X | (경계 없음) | | | |

세 번째 줄은 코리안쌤의 `@ReadOnlyQuery`입니다. 실제 트랜잭션이 없으면 Spring은 flush 모드만 `MANUAL`로 두고, 세션을 읽기 전용으로 만들지는 않았어요. 그래서 **스냅샷은 그대로 만듭니다.** 그래도 flush가 일어나지 않으니 엔티티를 바꿔도 저장되지 않았어요(실험 뒤 DB의 제목이 그대로였습니다).

네 번째 줄처럼 아무 경계 없이 Repository를 부르면, 호출마다 `EntityManager`가 새로 열리고 바로 닫힙니다. 돌려받은 엔티티는 이미 장부에서 떨어져 나간(detached) 상태라 `em.contains()`가 `false`였어요. 이 상태에서 지연 로딩 연관을 건드리면 `LazyInitializationException`이 납니다.

### 그래서 얼마를 아끼는가

"스냅샷을 만들지 않아 메모리를 아낀다"는 부분을 재 봤습니다. 강의 1만 건(컬럼 4개)을 읽을 때 스레드가 할당한 바이트와, GC를 돌린 뒤 남아 있는 힙을 쟀어요. 15번씩 돌린 중앙값입니다.

| 경계 | 로딩 중 할당 | GC 후 남은 힙 | `flush()` 시간 |
| --- | --- | --- | --- |
| `@Transactional` | 9,463KB | 4,171KB | 488µs |
| `@Transactional(readOnly = true)` | 9,463KB | **3,858KB** | 375µs |

결과가 예상과 조금 달랐습니다.

1. **할당량은 같았습니다.** Hibernate 7은 결과 행을 엔티티로 만들 때 값 배열을 어차피 만듭니다. readOnly면 그 배열을 `EntityEntry`에 보관하지 않을 뿐이에요.
2. **남는 메모리는 313KB(약 7.5%) 줄었습니다.** 엔티티 하나당 약 32바이트, 컬럼 4개짜리 `Object[]` 하나 크기예요. 값 객체 자체는 엔티티와 공유하니 배열 껍데기만큼만 아낍니다.
3. **변경 감지 비용은 1만 건에 0.5ms 정도**였습니다. 차이는 0.1ms예요.

컬럼이 많고 한 트랜잭션에서 엔티티를 수십만 개 읽는 배치라면 의미가 있습니다. 하지만 일반적인 API 조회에서는 **readOnly의 Hibernate 쪽 이득이 성능보다 안전장치에 가깝습니다.** 실수로 바꾼 엔티티가 저장되지 않는다는 점이 더 커요.

## [실무 적용 - 무엇을 기억할까]

1. **1차 캐시는 트랜잭션 안에서만 의미가 있습니다.** 서비스마다 트랜잭션을 쪼개면 같은 엔티티를 매번 다시 읽어요.
2. **JPQL은 항상 DB에 갑니다.** 1차 캐시로 쿼리를 줄이려면 `findById`/`em.find`를 써야 하고, 반대로 `findById`는 Spring Data에서 자체 트랜잭션을 엽니다([65번 글](/posts/65-readonly-transaction-extra-queries/)).
3. **readOnly 안에서 엔티티를 바꾸면 조용히 버려집니다.** 예외도 없어요. 쓰기가 섞일 수 있는 메서드에는 readOnly를 붙이지 않습니다. 쓰기 트랜잭션이 readOnly 트랜잭션에 참여할 때도 같은 일이 생기는데, 그 경우는 [전파 글](/posts/67-spring-transaction-propagation/)에서 다룹니다.
4. **readOnly + SUPPORTS는 flush만 막고 스냅샷은 만듭니다.** 대량 조회의 메모리를 줄이는 용도로는 쓸 수 없어요. 그럴 때는 DTO 프로젝션으로 읽는 편이 낫습니다. 엔티티를 장부에 올리지 않으니까요.

## [결론]

영속성 컨텍스트는 읽은 엔티티와 그때의 값(스냅샷)을 적어 두는 장부입니다. flush 때 스냅샷과 지금 값을 비교해 UPDATE를 만들어요. readOnly 트랜잭션은 이 장부를 읽기 전용으로 만들어서 스냅샷 보관과 flush를 끕니다.

재 보니 그 이득은 1만 건에 메모리 313KB, flush 0.1ms였습니다. **readOnly의 Hibernate 쪽 가치는 성능보다 "실수로 바꾼 값이 저장되지 않는다"는 안전장치**에 있어요. DB 쪽 비용과 이득은 [65번 글](/posts/65-readonly-transaction-extra-queries/)에, MVCC와 트랜잭션 ID는 [InnoDB 글](/posts/44-mysql-innodb-internals/)에 정리했습니다.

## [참고 자료]

- [Hibernate ORM 7.0 User Guide](https://docs.jboss.org/hibernate/orm/7.0/userguide/html_single/Hibernate_User_Guide.html): Persistence Context, Flushing, Read-only entities 장
- [Jakarta Persistence 3.2 명세](https://jakarta.ee/specifications/persistence/3.2/jakarta-persistence-spec-3.2): `FlushModeType` (AUTO, COMMIT)
- [Spring Data JPA, Transactionality](https://docs.spring.io/spring-data/jpa/reference/jpa/transactions.html): Repository 기본 트랜잭션과 readOnly 플래그
- [JpaTransactionManager (Spring Framework Javadoc)](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/orm/jpa/JpaTransactionManager.html)
- 카카오페이 기술 블로그, [JPA Transactional 잘 알고 쓰고 계신가요?](https://tech.kakaopay.com/post/jpa-transactional-bri/)
- [@Transactional(readOnly = true)는 항상 성능에 좋을까?](https://hstory0208.tistory.com/entry/TransactionalreadOnly-true%EB%8A%94-%EC%96%B4%EB%96%A4-%EC%B5%9C%EC%A0%81%ED%99%94%EA%B0%80-%EC%9D%B4%EB%A4%84%EC%A7%88%EA%B9%8C)
