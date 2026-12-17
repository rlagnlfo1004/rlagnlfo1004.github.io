import { visit } from "unist-util-visit";

/**
 * 본문 h2·h3 의 글자를 자기 자신을 가리키는 링크로 감쌉니다.
 *
 * 제목에 마우스를 올리면 왼쪽 여백에 '#' 이 나타나고 글자에 밑줄이 붙어서, 눌러서 이
 * 자리의 주소를 복사할 수 있다는 것을 알려 줍니다. 모양은 global.css 의 .heading-anchor.
 *
 * id 가 있어야 하므로 astro.config 에서 rehypeHeadingIds 를 이 플러그인 앞에 둡니다.
 * 제목 안에 이미 링크가 있으면 링크 안에 링크가 생기므로 건드리지 않습니다.
 *
 * 글 66편이 제목을 `## [배경 - ...]` 처럼 대괄호로 감싸 두었습니다. 목차
 * (TableOfContents.astro)처럼 본문에서도 감싼 대괄호를 걷어 냅니다. 원문과 id 는
 * 그대로 두므로 이미 공유된 #주소는 깨지지 않습니다.
 */
function stripBrackets(children) {
  const texts = children.filter((c) => c.type === "text");
  const first = texts[0];
  const last = texts[texts.length - 1];
  if (!first || !last) return;
  if (!/^\s*\[/.test(first.value) || !/\]\s*$/.test(last.value)) return;
  first.value = first.value.replace(/^\s*\[/, "");
  last.value = last.value.replace(/\]\s*$/, "");
}

export default function rehypeHeadingAnchor() {
  return (tree) => {
    visit(tree, "element", (node) => {
      if (node.tagName !== "h2" && node.tagName !== "h3") return;
      const id = node.properties?.id;
      if (!id) return;
      stripBrackets(node.children);
      let hasLink = false;
      visit(node, "element", (child) => { if (child.tagName === "a") hasLink = true; });
      if (hasLink) return;

      node.children = [{
        type: "element",
        tagName: "a",
        properties: { className: ["heading-anchor"], href: `#${id}` },
        children: node.children,
      }];
    });
  };
}
