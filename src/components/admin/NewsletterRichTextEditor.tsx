import { useEffect } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Redo2,
  Table2,
  Underline as UnderlineIcon,
  Undo2,
} from "lucide-react";
import { EditorContent, useEditor } from "@tiptap/react";
import { TableKit } from "@tiptap/extension-table";
import Color from "@tiptap/extension-color";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import StarterKit from "@tiptap/starter-kit";

type Props = {
  content: string;
  disabled?: boolean;
  onChange: (html: string, text: string) => void;
};

const toolbarButtonClass =
  "inline-flex h-9 w-9 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export function NewsletterRichTextEditor({ content, disabled = false, onChange }: Props) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      TextStyle,
      Color.configure({ types: ["textStyle"] }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit,
    ],
    content,
    editable: !disabled,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": "Newsletter message",
        "aria-multiline": "true",
        class:
          "min-h-56 p-4 text-sm leading-7 outline-none [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-brand [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-brand [&_h3]:mb-2 [&_h3]:mt-3 [&_h3]:text-lg [&_h3]:font-semibold [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_blockquote]:border-l-4 [&_blockquote]:border-primary [&_blockquote]:pl-3 [&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-border [&_th]:bg-brand [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_th]:text-white [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1",
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      onChange(currentEditor.getHTML(), currentEditor.getText({ blockSeparator: "\n" }).trim());
    },
  });

  useEffect(() => {
    if (editor && editor.getHTML() !== content) {
      editor.commands.setContent(content, { emitUpdate: false });
    }
  }, [content, editor]);

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [disabled, editor]);

  function run(action: () => void) {
    if (!disabled) action();
  }

  return (
    <div className="overflow-hidden rounded-md border border-input bg-background">
      <div
        aria-label="Newsletter text formatting"
        className="flex flex-wrap items-center gap-1 border-b bg-muted/30 p-2"
        role="toolbar"
      >
        <button
          type="button"
          aria-label="Bold"
          aria-pressed={editor?.isActive("bold") ?? false}
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().toggleBold().run())}
        >
          <Bold className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Italic"
          aria-pressed={editor?.isActive("italic") ?? false}
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().toggleItalic().run())}
        >
          <Italic className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Underline"
          aria-pressed={editor?.isActive("underline") ?? false}
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().toggleUnderline().run())}
        >
          <UnderlineIcon className="h-4 w-4" />
        </button>
        <span aria-hidden="true" className="mx-1 h-5 border-l" />
        <button
          type="button"
          aria-label="Heading 1"
          aria-pressed={editor?.isActive("heading", { level: 1 }) ?? false}
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().toggleHeading({ level: 1 }).run())}
        >
          <Heading1 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Heading 2"
          aria-pressed={editor?.isActive("heading", { level: 2 }) ?? false}
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().toggleHeading({ level: 2 }).run())}
        >
          <Heading2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Bulleted list"
          aria-pressed={editor?.isActive("bulletList") ?? false}
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().toggleBulletList().run())}
        >
          <List className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Numbered list"
          aria-pressed={editor?.isActive("orderedList") ?? false}
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().toggleOrderedList().run())}
        >
          <ListOrdered className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Insert fee table"
          className={toolbarButtonClass}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() =>
            run(() =>
              editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
            )
          }
        >
          <Table2 className="h-4 w-4" />
        </button>
        <span aria-hidden="true" className="mx-1 h-5 border-l" />
        {[
          { label: "Align left", icon: AlignLeft, value: "left" as const },
          { label: "Align center", icon: AlignCenter, value: "center" as const },
          { label: "Align right", icon: AlignRight, value: "right" as const },
        ].map(({ label, icon: Icon, value }) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            aria-pressed={editor?.isActive({ textAlign: value }) ?? false}
            className={toolbarButtonClass}
            disabled={disabled || !editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run(() => editor?.chain().focus().setTextAlign(value).run())}
          >
            <Icon className="h-4 w-4" />
          </button>
        ))}
        <label className="ml-1 inline-flex h-9 items-center gap-2 rounded-md border px-2 text-xs text-muted-foreground">
          Text color
          <input
            aria-label="Text color"
            className="h-5 w-5 cursor-pointer border-0 bg-transparent p-0"
            type="color"
            value="#680915"
            disabled={disabled || !editor}
            onChange={(event) =>
              run(() => editor?.chain().focus().setColor(event.target.value).run())
            }
          />
        </label>
        <span aria-hidden="true" className="mx-1 h-5 border-l" />
        <button
          type="button"
          aria-label="Undo"
          className={toolbarButtonClass}
          disabled={disabled || !editor?.can().undo()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().undo().run())}
        >
          <Undo2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Redo"
          className={toolbarButtonClass}
          disabled={disabled || !editor?.can().redo()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(() => editor?.chain().focus().redo().run())}
        >
          <Redo2 className="h-4 w-4" />
        </button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
