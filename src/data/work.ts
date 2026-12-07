import type { ImageMetadata } from "astro";
import ajouEventLogo from "../assets/logos/ajouevent.png";
import hamalabLogo from "../assets/logos/hamalab.png";
import mailsangjaLogo from "../assets/logos/mailsangja.png";
import aoldaLogo from "../assets/logos/aolda.svg";
import koreanssamLogo from "../assets/logos/koreanssam.png";
import mirLogo from "../assets/logos/mir.png";

/** 홈의 작업 목록과 소개 페이지가 같은 내용을 보도록 한 곳에 둡니다.
    코리안쌤, 미르, 아주이벤트는 이력서 v5.3(2026.12.06)의 문장을 옮긴 것입니다.
    메일상자와 아올다 클라우드는 이력서의 수상과 활동 항목, 그리고 이전 판 이력서의
    문장으로 채웠습니다. 지원동기와 전화번호는 공개 페이지에 싣지 않습니다. */
export interface Task {
  title: string;
  points: string[];
  /** 이 과제를 자세히 적은 글의 slug. */
  post?: string;
}

export interface Work {
  /** 소개 페이지의 앵커(#id)로 씁니다. */
  id: string;
  logo: ImageMetadata | null;
  /** 바탕색까지 포함된 정사각형 로고. 칸을 여백 없이 꽉 채웁니다. */
  logoFill?: boolean;
  name: string;
  role: string;
  period: string;
  org?: string;
  links: { label: string; href: string }[];
  /** 글의 frontmatter `project` 값. 관련 글을 세고 거를 때 씁니다. */
  project: string;
  summary: string;
  stack: string[];
  /** 운영 규모나 부하 조건처럼 숫자를 읽는 데 필요한 전제. */
  scale?: { label: string; text: string };
  /** 홈의 행에 올리는 값. */
  stats: { label: string; value: string }[];
  deltas?: { label: string; before: string; after: string }[];
  tasks: Task[];
  /** 과제 단위로 나누지 않은 프로젝트에서 한 일. */
  points?: string[];
}

export const career = {
  id: "hamalab",
  logo: hamalabLogo,
  name: "(주)하마랩",
  role: "백엔드 개발 인턴",
  period: "2026.06 ~ 재직 중",
  href: "https://hamalab.io",
  wins: [
    "서비스 서버 2개(케이톡, 코리안쌤)와 공통 플랫폼 서버로 이루어진 MSA 환경에서 코리안쌤 서버 개발과 공통 플랫폼의 포인트와 회원 도메인 전담",
    "사내 공용 OCI 미디어 파이프라인(인코딩, 전사, 완료 웹훅) 구축",
    "LLM 파이프라인 구축으로 한국어 학습 문항 8,009개와 5개 언어 번역 62,540칸 생성",
  ],
};

export const services: Work[] = [
  {
    id: "koreanssam",
    logo: koreanssamLogo,
    logoFill: true,
    name: "코리안쌤",
    role: "외국인 대상 한국어 학습 앱",
    period: "2026.06 ~ 운영 중",
    org: "(주)하마랩",
    links: [
      { label: "App Store", href: "https://apps.apple.com/kr/app/koreanssam/id1552649907" },
      { label: "Google Play", href: "https://play.google.com/store/apps/details?id=com.dgmonglab.peopleAndTalk" },
    ],
    project: "코리안쌤",
    summary:
      "다국적 학습자에게 레벨 테스트, 문제 출제, 채점을 제공하는 한국어 학습 앱으로, 케이톡 서비스와 회원, 포인트를 공유하는 서비스입니다.",
    stack: ["Java", "Spring Boot", "JPA/Hibernate", "MySQL", "OCI", "Prometheus", "Grafana", "OpenAI"],
    stats: [
      { label: "LLM으로 만든 학습 문항", value: "8,009개" },
      { label: "5개 언어 번역", value: "62,540칸" },
      { label: "업로드를 자동화한 영상", value: "943편" },
    ],
    tasks: [
      {
        title: "MSA 환경에서 두 서비스가 공유하는 회원 포인트 지갑의 Saga Orchestration 기반 분산 트랜잭션 설계",
        points: [
          "케이톡과 코리안쌤은 포인트 지갑을 공통 서버 DB에, 콘텐츠 소유는 각 서비스 DB에 저장해 차감과 지급을 한 트랜잭션으로 묶을 수 없고, 타임아웃이나 지급 실패 시 포인트는 차감됐는데 콘텐츠는 지급되지 않은 상태 발생 가능",
          "서비스 서버를 Coordinator로 두고 요청 이력 저장, 공통 포인트 차감, 콘텐츠 소유 상태 저장을 3단계로 실행하는 Saga Orchestration 적용",
          "포인트 차감 호출 전에 요청 이력을 먼저 커밋해, 처리 실패 뒤에도 되돌릴 차감과 요청 상태를 추적할 근거로 보존",
          "차감 타임아웃은 결과를 알 수 없어 같은 멱등키로 Full Jitter Exponential Backoff 3회 재시도, 실패 시 보상 배치가 소유 확인 뒤 환급",
          "동시 구매는 서비스 DB의 회원과 콘텐츠 UNIQUE로 409 차단, 두 서비스의 동시 차감은 공통 서버의 회원 지갑 행 Pessimistic Lock으로 직렬화",
          "차감 직후와 환급 도중 테스트 프로세스를 SIGKILL로 종료해도, 남은 이력으로 보상 배치가 중복 없이 환급해 Eventual Consistency 도달 검증",
        ],
      },
      {
        title: "서울과 싱가포르 Replication Lag에도 깨지지 않는 API 계약과 회원별 Primary 라우팅 설계",
        points: [
          "서울 Primary(RW)와 싱가포르 Replica(RO) 읽기 분산에서 제출 직후 다음 조회가 복제 전 값을 읽어, 같은 문항이 반복되는 Stale Read 발생",
          "Primary가 Replica 반영을 기다리지 않아 고정 대기로는 최신 조회를 보장할 수 없어, 쓰기 직후 재조회가 필요 없는 API 계약 선택",
          "QA 환경에 복제 지연 1초를 주입해 쓰기 직후 Replica를 읽는 API를 찾고, 답안 제출 응답에 다음 문제를 담아 재조회 제거",
          "재조회가 필요한 프로필과 진도는 저장 뒤 Caffeine 회원별 마커를 남겨, 실측 지연 53~55ms보다 긴 100ms 동안 해당 회원만 Primary 조회",
        ],
      },
      {
        title: "OCI 이벤트 기반 미디어 파이프라인 구축과 Direct Buffer 상한 제어로 영상 943편 업로드 자동화",
        post: "62-excel-driven-media-ingest-pipeline",
        points: [
          "Google Drive 링크만 있던 영상 943편은 편당 내려받기, 적재, 인코딩, 전사, DB 등록 5단계, 총 4,715회 수동 조작이 필요한 상황",
          "관리자 엑셀 업로드 1회로 영상 링크를 접수하고, 스케줄러가 원본을 내려받아 Object Storage에 자동 적재",
          "사내 다른 서비스도 쓰도록 Object Storage 적재가 Events를 거쳐 인코딩과 전사로 이어지고, 완료 시 서비스별 웹훅으로 알리는 이벤트 흐름 구성",
          "원본 38편 적재 중 OCI SDK가 재시도에 대비해 파일 스트림을 통째로 메모리에 복사해, Direct Buffer 초과로 HTTP 커넥션 풀이 닫혀 25편 실패",
          "SDK 기본 재시도를 끄고 파일을 UploadManager에 직접 전달해 메모리 복사를 없애고, 16MiB 멀티파트와 동시 반입 2건으로 메모리 상한 제어",
          "영상 943편의 수동 조작 4,715회를 관리자 엑셀 업로드 1회로 줄이고, 영상과 이미지, 자막을 포함한 파일 3,611건 적재",
        ],
      },
      {
        title: "LLM 파이프라인 구축으로 한국어 학습 문항 8,009개와 5개 언어 번역 62,540칸 생성",
        post: "64-llm-korean-learning-content-pipeline",
        points: [
          "한국어 교재 PDF만 있던 상황에서, 교재를 넣으면 받침, 조사, 활용 정답은 규칙 엔진이, 문항 문장은 LLM이 만드는 문항 생성 파이프라인 구축",
          "번역은 용어집 규칙 검사로 1차, 판정 모델의 원문 비교와 역번역으로 2차 검수해, 모두 통과한 53,715칸(약 86%)은 사람 개입 없이 확정",
          "Lv1~3 2,279문항을 먼저 출시하고 사용자 반응에 맞춰 용어집과 검사 규칙을 보강해, Lv4~6 2,117문항은 리소스 수령 다음 날 생성",
        ],
      },
    ],
  },
  {
    id: "ajouevent",
    logo: ajouEventLogo,
    name: "아주이벤트",
    role: "학교 공지사항 알림 서비스",
    period: "2025.06 ~ 운영 중",
    links: [
      { label: "Service", href: "https://www.ajouevent.com/" },
      { label: "GitHub", href: "https://github.com/AjouEvent" },
    ],
    project: "아주이벤트",
    summary:
      "50여 개 공지사항 게시판을 크롤링하여 공지사항과 키워드 구독과 실시간 푸시 알림을 제공하는 공지사항 알림 서비스입니다.",
    stack: ["Java", "Spring Boot", "MySQL", "Redis", "Firebase FCM", "Go", "AWS", "Docker", "Prometheus", "Grafana"],
    scale: {
      label: "운영 규모",
      text: "가입자 466명, MAU 300명, 누적 접속자 2,800명, 최근 90일간 푸시 알림 75,000건 전송",
    },
    stats: [
      { label: "가입자", value: "466명" },
      { label: "MAU", value: "300명" },
    ],
    deltas: [
      { label: "푸시 10만 건 발송", before: "374초", after: "56초" },
      { label: "웹훅 수신 API P95", before: "5,240ms", after: "2,530ms" },
    ],
    tasks: [
      {
        title: "웹훅 논블로킹 전환과 블로킹 전송 풀 재설계로 푸시 10만 건 발송 374초 → 56초",
        post: "63-fcm-bulk-push-version-history",
        points: [
          "새 공지 웹훅마다 구독자 푸시를 FCM 응답까지 동기로 보내, 스레드 덤프에서 서블릿 스레드와 Firebase 스레드가 1:1로 늘어나는 병목 확인",
          "Future.get() 대기를 콜백으로 바꿔 서블릿 스레드 점유를 없앴지만, 콜백이 Firebase 스레드에서 DB Write까지 실행하는 2차 병목 확인",
          "발송 결과 DB Write를 전용 콜백 스레드 풀로 분리해, k6 최대 200 VU 기준 웹훅 수신 API P95 5,240ms → 2,530ms",
          "Little's Law로 10만 건 1분 목표(1,700건/s) × FCM 응답 100ms ≈ 170을 얻어 블로킹 전송 풀을 200개로 산정",
          "Semaphore로 처리 중 400건 배치를 3개까지만 두는 Backpressure로 큐 넘침 거절 뒤 재발송의 중복 수신 208명 → 0명",
          "응답 110ms 모의 FCM 10만 건에서 블로킹 전송이 32개에 묶이던 병목을 없애 발송 구간 374초 → 56초로 1분 목표 달성",
        ],
      },
      {
        title: "Redis Dirty Set 패턴을 활용한 조회수 집계 최적화",
        post: "02-redis-lua-delta-flush",
        points: [
          "인기 공지 랭킹과 홈 노출 순서를 정하는 조회수를 상세 조회 1건마다 DB에 바로 UPDATE해, 모든 읽기가 DB 쓰기 부하로 바뀌는 구조",
          "조회수는 수 분 지연을 허용할 수 있어, Redis에 먼저 쓰고 3분마다 DB에 반영하는 Write-Behind 방식의 Eventual Consistency 구조 선택",
          "회원 ID 또는 비회원 IP와 User-Agent로 만든 24시간 TTL 키를 SET NX로 선점해, 첫 조회만 조회수 증가(INCR)와 Dirty Set(SADD)에 반영",
          "3분마다 Dirty Set의 변경 공지(SSCAN)만 DB에 더하고, 차감(DECRBY)과 0 이하 키 삭제를 Lua Script로 묶어 반영 중 들어온 조회수 보존",
          "DB 커밋 뒤 Redis 기록이 실패하면 같은 증가분이 다음 배치에 또 더해지는 이중 반영을 막기 위해, 커밋 이후 실패는 차감만 재시도하도록 분리",
        ],
      },
    ],
  },
  {
    id: "mir",
    logo: mirLogo,
    logoFill: true,
    name: "미르",
    role: "좌석 지정 영화 예매 시스템",
    period: "2026.05 ~ 2026.11",
    links: [{ label: "GitHub", href: "https://github.com/rlagnlfo1004/movie-ticketing-system" }],
    project: "선착순예매",
    summary:
      "예매 오픈에 몰리는 요청을 대기열로 받아, 좌석 선점부터 PG 결제와 예매 확정까지 중복 없이 처리하는 좌석 지정 영화 예매 시스템입니다.",
    stack: ["Java", "Spring Boot", "MySQL", "Redis(Lua, Streams, Sentinel)", "Docker", "AWS EC2", "k6", "Prometheus", "Grafana"],
    scale: {
      label: "부하 조건",
      text: "3만 명 10초 등록 예매 시나리오(1,000석 상영 1개), 초당 100건에서 3,200건까지 60초씩 늘린 좌석 선점 부하",
    },
    stats: [],
    deltas: [
      { label: "좌석 선점 P95", before: "3,533ms", after: "4.53ms" },
      { label: "deadlock", before: "172건", after: "0건" },
      { label: "worker 중단 중 누락", before: "584석", after: "0석" },
    ],
    tasks: [
      {
        title: "Redis Sorted Set 대기열과 입장 스케줄러로 3만 명 예매 오픈 요청을 1초 300명씩 입장 제어",
        post: "38-redis-zset-waiting-queue-admission",
        points: [
          "예매 오픈 10초 동안 3만 명이 1,000석을 두고 몰려, 요청을 그대로 받으면 모든 사용자가 동시에 좌석 선점을 시도하는 구조",
          "등록 시각을 점수로 둔 Sorted Set에 ZADD NX로 넣어 재등록에도 순번을 유지하고, ZRANK와 ZCARD로 내 순번과 전체 대기 인원 응답",
          "waiting-api 3대 중 Redis 락을 잡은 1대의 스케줄러만 1초마다 ZPOPMIN으로 최대 300명을 꺼내 입장 키(TTL 5분) 발급",
          "3만 명 10초 등록 시나리오에서 대기열 등록 오류 0건, 입장한 사용자만 좌석 선점 API에 진입",
        ],
      },
      {
        title: "좌석 다중 선점의 deadlock과 상영 행 직렬화를 Redis Lua 원자 선점으로 바꿔 P95 3.5초 → 4.5ms",
        points: [
          "1~4석을 한 번에 잡는 선점을 SELECT FOR UPDATE로 처리해, 초당 최대 3,200건 부하에서 deadlock 172건과 P95 3.5초 지연 발생",
          "InnoDB 상태 기록에서 좌석 행을 반대 순서로 잠근 순환 대기와, 외래 키 검사로 잡힌 상영 행 공유 락의 배타 락 전환 대기 확인",
          "좌석 번호 정렬과 상영 행 배타 락 선행으로 deadlock은 172 → 46건 줄었지만, 모든 선점이 상영 행 하나를 거쳐 P95는 3,471ms로 유지",
          "좌석 상태의 SSOT를 Redis로 옮겨 전 좌석 검사와 선점을 Lua script 한 번으로 처리하고, MySQL (상영, 좌석) UNIQUE로 이중 예매 재차단",
          "같은 선점 부하에서 deadlock 172 → 0건, 충돌 응답을 포함한 전체 선점 P95 3,533ms → 4.53ms",
        ],
      },
      {
        title: "worker 중단 중 유실되던 예매 확정 이벤트를 Redis Streams로 바꿔 누락 584석 → 0석",
        points: [
          "확정된 예매를 MySQL에 적재하는 worker를 약 45초 중단하자, 메시지를 저장하지 않는 Pub/Sub 특성상 확정 782석 중 584석이 DB에서 누락",
          "Pub/Sub을 Redis Streams으로 전환해 좌석 확정(SADD)과 이벤트 기록(XADD)은 Lua script로 원자 처리하고, DB 커밋이 끝난 메시지만 XACK",
          "커밋 전에 종료된 pending 메시지는 XAUTOCLAIM으로 회수하고, 재전달돼도 (상영, 좌석) UNIQUE 제약과 INSERT IGNORE로 한 번만 반영",
          "동일 worker 중단 시험에서 누락 584석 → 0석, 종료 중 쌓인 미처리 194건도 재시작 뒤 모두 적재(최종 Redis 686석 = MySQL 686석)",
        ],
      },
      {
        title: "결제 직후 브라우저 종료로 누락되던 예매 확정을 PG 웹훅 멱등 처리로 바꿔 누락 0건",
        points: [
          "결제 완료를 클라이언트 완료 API로만 인지해, 결제 직후 브라우저를 닫으면 승인된 결제가 예매로 이어지지 않는 문제 상황",
          "클라이언트와 별개로 예매를 확정하는 PG 웹훅 경로를 추가하고, 서명 검증 뒤 PG 결제 조회로 상태와 금액을 재확인해 확정",
          "완료 API와 웹훅이 동시에 도착해도 결제 확정을 Lua script 한 번으로 처리해 예매는 한 번만 생성, 늦은 요청은 저장된 결과 반환",
          "결제 승인 뒤 10%가 완료 API를 호출하지 않는 3만 명 예매 시나리오에서 승인됐지만 예매가 없는 결제 21~28건 → 0건",
        ],
      },
    ],
  },
  {
    id: "mailsangja",
    logo: mailsangjaLogo,
    name: "메일상자",
    role: "AI 기반 다중 계정 메일 인박스 자동화",
    period: "2026.03 ~ 운영 중",
    org: "4인 팀 캡스톤디자인",
    links: [{ label: "Service", href: "https://mail.ajou.app/" }],
    project: "메일상자",
    summary:
      "여러 Gmail 계정을 한 인박스에서 보고, 자동 분류와 대화 맥락 기반 답장 초안을 제공합니다. SOFTCON 장려상(3등)과 인기상을 받았습니다.",
    stack: ["Java", "Spring Boot", "PostgreSQL", "pgvector", "Redis", "RabbitMQ", "Spring AI"],
    scale: { label: "운영 규모", text: "가입자 322명, MAU 200명" },
    stats: [
      { label: "가입자", value: "322명" },
      { label: "MAU", value: "200명" },
    ],
    tasks: [],
    points: [
      "Pub/Sub 수신 뒤 조회와 저장, 전송을 요청 안에서 한 번에 처리하던 구조를 RabbitMQ 기반 비동기로 옮겨 backpressure 와 실패 격리를 얻었습니다.",
      "같은 Gmail 스레드를 동시에 처리하며 생기던 경쟁 상태를 비관적 잠금과 Unique 제약으로 막았습니다.",
      "결제 직후 네트워크가 끊기면 결제와 플랜 상태가 어긋나던 것을 결제사 웹훅으로 서버가 확정하도록 바꿨습니다.",
    ],
  },
  {
    id: "aolda",
    logo: aoldaLogo,
    name: "아올다 클라우드",
    role: "OpenStack 기반 클라우드 콘솔",
    period: "2025.03 ~ 2025.12",
    org: "프라이빗 클라우드 아올다 1기 개발팀",
    links: [{ label: "GitHub", href: "https://github.com/Aolda/cloud-console-backend" }],
    project: "아올다 클라우드",
    summary:
      "아주대학교 학생 전용 IaaS 플랫폼을 운영하는 Private CSP 소학회에서, 자체 관리 콘솔의 백엔드 개발에 참여했습니다.",
    stack: ["Java", "Spring Boot", "OpenStack", "Resilience4j", "ShedLock", "Loki", "Tempo", "Prometheus", "Grafana"],
    stats: [],
    tasks: [],
    points: [
      "외부 컴포넌트 하나가 느려지면 전체가 같이 멈추던 것을 Circuit Breaker 와 Retry 로 끊어 장애 전파를 막았습니다.",
      "OpenStack 과 로컬 DB 가 어긋나는 문제를 보상 트랜잭션과 ShedLock 기반 검증 스케줄러로 맞췄습니다.",
      "흩어져 있던 로그와 트레이스, 메트릭을 Loki, Tempo, Prometheus, Grafana 로 모았습니다.",
    ],
  },
];

/** 글 목록의 프로젝트 필터가 늘어서는 순서. */
export const PROJECT_ORDER = [
  "코리안쌤", "레인보우TV", "아주이벤트", "메일상자", "아올다 클라우드", "선착순예매", "공통", "회고",
];
