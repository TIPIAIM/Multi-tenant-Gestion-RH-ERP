import { Fragment } from "react";
import { extractDiscussionLinks } from "./discussion-link-utils";
export { extractDiscussionLinks } from "./discussion-link-utils";

export function LinkifiedText({ text }: { text: string }) {
  const links = extractDiscussionLinks(text);
  let position = 0;
  return <>{links.map(link => {
    const before = text.slice(position, link.start);
    position = link.end;
    return <Fragment key={link.start}>{before}<a className="discussion-message-link" href={link.href} target="_blank" rel="noopener noreferrer">{link.text}</a></Fragment>;
  })}{text.slice(position)}</>;
}
