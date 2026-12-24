import { Fragment } from "react";
import { extractDiscussionLinks } from "./discussion-link-utils";

export function LinkifiedText({ text }: { text: string }) {
  const links = extractDiscussionLinks(text);
  return <>{links.map((link, index) => {
    const before = text.slice(links[index - 1]?.end ?? 0, link.start);
    return <Fragment key={link.start}>{before}<a className="discussion-message-link" href={link.href} target="_blank" rel="noopener noreferrer">{link.text}</a></Fragment>;
  })}{text.slice(links.at(-1)?.end ?? 0)}</>;
}
