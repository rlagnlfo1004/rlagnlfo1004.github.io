import type { ImageMetadata } from "astro";
import type { CollectionEntry } from "astro:content";

// 글마다 썸네일 한 장.
//  1) 본문에 그림 파일이 있으면 그 첫 그림을 쓴다.
//  2) 없으면 src/assets/thumbs/NN.png 를 쓴다. 본문의 첫 다이어그램을 구운 것이거나,
//     다이어그램도 없는 글은 주제 색과 기술 로고, 핵심 태그로 만든 그림이다.
const bodyAssets = import.meta.glob<{ default: ImageMetadata }>(
  "/src/assets/posts/**/*.{png,jpg,jpeg,webp}",
  { eager: true }
);
const baked = import.meta.glob<{ default: ImageMetadata }>("/src/assets/thumbs/*.png", { eager: true });

export function thumbOf(post: CollectionEntry<"posts">): string | undefined {
  const m = (post.body ?? "").match(/<img[^>]+src="([^"]+)"|!\[[^\]]*\]\(([^)\s]+)\)/);
  if (m) {
    const src = m[1] ?? m[2];
    if (src.startsWith("/")) return src;
    const hit = bodyAssets["/src/assets/" + src.replace(/^(\.\.\/)+assets\//, "")];
    if (hit) return hit.default.src;
  }
  return baked[`/src/assets/thumbs/${post.id.slice(0, 2)}.png`]?.default.src;
}
