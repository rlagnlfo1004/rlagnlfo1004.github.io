import llmPipeline from "../assets/posts/64/llm-content-pipeline.png";
// 본문의 SVG(/diagrams/63/v5-architecture.svg)를 그림 파일로 구운 것. SVG 는 글꼴을 품고 있어서
// 캐러셀이 움직일 때마다 다시 그리느라 버벅였다.
import fcmV5 from "../assets/posts/63/v5-architecture.png";

/** 대표 글 세 편과, 각 글의 본문에서 고른 그림 한 장. 글 페이지 맨 위의 캐러셀이 씁니다.
    fit 이 cover 면 칸을 꽉 채우고(터미널 화면), contain 이면 그림 전체를 보여 줍니다(구조도). */
export const CORE = [
  {
    id: "65-readonly-transaction-extra-queries",
    image: "/diagrams/65/general-log-before.webp",
    alt: "MySQL general log. 상세 API 한 번에 SET 과 COMMIT 이 select 사이사이에 끼어 열여덟 줄이 나간다",
    fit: "contain",
    bg: "#F4F4F5",
  },
  {
    id: "63-fcm-bulk-push-version-history",
    image: fcmV5.src,
    alt: "v5 구조. dispatch, 전송, callback 세 풀과 Semaphore 허가의 흐름",
    fit: "contain",
    bg: "#FFFFFF",
  },
  {
    id: "64-llm-korean-learning-content-pipeline",
    image: llmPipeline.src,
    alt: "교재 PDF에서 5개 언어 학습 콘텐츠까지 이어지는 파이프라인",
    fit: "contain",
    bg: "#F6F8FD",
  },
] as const;
