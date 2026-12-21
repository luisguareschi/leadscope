"use client";

import { useEffect, useMemo, useRef } from "react";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { cn } from "cn";
import { normalizeLinkUrl } from "@/lib/instructions-editor-commands";

/** Read-only Tiptap Markdown renderer with 1:1 visual parity with the rich editor. */
export function MarkdownPreview({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const lastContentRef = useRef(content);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        underline: false,
        link: {
          openOnClick: true,
          autolink: false,
          defaultProtocol: "https",
          isAllowedUri: (url) => normalizeLinkUrl(url) !== null,
          HTMLAttributes: {
            rel: "noopener noreferrer",
            target: "_blank",
          },
        },
      }),
      TableKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown.configure({
        markedOptions: {
          gfm: true,
          breaks: true,
        },
      }),
    ],
    [],
  );

  const editor = useEditor({
    extensions,
    content,
    contentType: "markdown",
    editable: false,
    immediatelyRender: false,
  });

  useEffect(() => {
    if (!editor) return;
    if (content === lastContentRef.current) return;
    lastContentRef.current = content;
    editor.commands.setContent(content, {
      contentType: "markdown",
      emitUpdate: false,
    });
  }, [editor, content]);

  return (
    <div className={cn("instructions-editor markdown-preview", className)}>
      {editor ? <EditorContent editor={editor} /> : null}
    </div>
  );
}
