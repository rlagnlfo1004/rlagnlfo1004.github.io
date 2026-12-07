/** 글 페이지가 글을 묶는 주제. 글 한 편은 주제 하나에만 속합니다.
    새 글을 쓰면 아래 posts 에 글 번호를 넣습니다. 넣지 않은 글은 '그 밖의 글'로 갑니다. */
export interface Category {
  id: string;
  name: string;
  /** 썸네일의 색상각(oklch hue). */
  hue: number;
  posts: number[];
}

export const CATEGORIES: Category[] = [
  { id: "spring-jpa", name: "Spring · JPA", hue: 150, posts: [9, 10, 18, 19, 46, 65, 66, 67] },
  { id: "mysql-db", name: "MySQL · DB", hue: 250, posts: [4, 8, 44, 48, 68] },
  { id: "redis", name: "Redis", hue: 25, posts: [2, 27, 28, 38, 39, 42, 43, 47, 53, 54, 55, 56, 57, 58, 59, 60] },
  { id: "messaging", name: "메시징 · 비동기", hue: 75, posts: [20, 21, 25, 29, 30, 41, 63] },
  { id: "payment", name: "결제 · 멱등성", hue: 300, posts: [11, 12, 34, 40, 51] },
  { id: "architecture", name: "MSA · 아키텍처", hue: 200, posts: [13, 14, 15, 23, 36, 49, 50] },
  { id: "resilience", name: "관측성 · 복원력", hue: 110, posts: [1, 3, 26, 33, 35, 37, 45, 52] },
  { id: "llm-search", name: "LLM · 검색", hue: 335, posts: [16, 17, 22, 24, 31, 32, 64] },
  { id: "media", name: "미디어 파이프라인", hue: 50, posts: [61, 62] },
  { id: "retro", name: "회고", hue: 275, posts: [5, 6, 7] },
];

export const OTHER: Category = { id: "etc", name: "그 밖의 글", hue: 250, posts: [] };

/** 글 id("65-readonly-...")의 앞 번호로 주제를 찾습니다. */
export function categoryOf(postId: string): Category {
  const n = Number.parseInt(postId, 10);
  return CATEGORIES.find((c) => c.posts.includes(n)) ?? OTHER;
}
