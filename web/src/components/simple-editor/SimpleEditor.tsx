// Adapted from Tiptap's Simple Editor template. See LICENSE in this folder.
import { EditorContent, EditorContext, NodeViewWrapper, ReactNodeViewRenderer, useCurrentEditor, useEditor, useEditorState, type NodeViewProps } from '@tiptap/react';
import { Highlight } from '@tiptap/extension-highlight';
import { Image } from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { TextAlign } from '@tiptap/extension-text-align';
import StarterKit from '@tiptap/starter-kit';
import { DESCRIPTION_IMAGE_LIMIT } from '@illi-knows/shared';
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Code, Heading3, Heading4, Highlighter, ImagePlus, Italic, Link2,
  List, ListOrdered, ListTodo, Quote, Redo2, SquareCode, Strikethrough, Subscript as SubscriptIcon, Superscript as SuperscriptIcon,
  Underline, Undo2, type LucideIcon
} from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useDescriptionImage, useImageSource } from '../../queries';
import './simple-editor.css';

function textAsParagraphs(text: string) {
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<p>${escaped}</p>`;
  }).join('');
}

function validLink(href: string) {
  try {
    return ['http:', 'https:', 'mailto:'].includes(new URL(href).protocol);
  } catch {
    return false;
  }
}

const HIGHLIGHT_COLORS = [
  { label: 'Harvest', value: 'harvest' },
  { label: 'Orange', value: 'orange' },
  { label: 'Storm', value: 'storm' }
] as const;
const ALIGNMENT = [
  { label: 'Align left', value: 'left', icon: AlignLeft },
  { label: 'Align center', value: 'center', icon: AlignCenter },
  { label: 'Align right', value: 'right', icon: AlignRight },
  { label: 'Justify', value: 'justify', icon: AlignJustify }
] as const;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ImageFiles = createContext<{ eventId?: string; files: Record<string, File> }>({ files: {} });

function InlineImageView({ node, deleteNode, updateAttributes }: NodeViewProps) {
  const { eventId, files } = useContext(ImageFiles);
  const id = node.attrs.imageId as string;
  const alt = node.attrs.alt as string;
  const staged = files[id];
  const saved = useDescriptionImage(eventId, id, staged);
  const imageRef = useImageSource(staged ?? saved.data);
  return (
    <NodeViewWrapper as="figure" className="editor-inline-image" contentEditable={false}>
      {staged || saved.data ? <img ref={imageRef} alt={alt} /> : (
        <p className="small muted">{saved.isError ? 'Image unavailable' : 'Loading image…'}</p>
      )}
      <div className="row">
        <input
          type="text"
          aria-label="Image alt text"
          placeholder="Describe this image"
          maxLength={120}
          value={alt}
          onChange={e => updateAttributes({ alt: e.target.value })}
        />
        <button type="button" className="btn btn-sm" onClick={deleteNode}>Remove image</button>
      </div>
    </NodeViewWrapper>
  );
}

const InlineImage = Image.extend({
  addAttributes() {
    return {
      imageId: {
        default: '',
        parseHTML: element => element.getAttribute('data-image-id'),
        renderHTML: attributes => ({ 'data-image-id': attributes.imageId })
      },
      alt: { default: '', parseHTML: element => element.getAttribute('alt') ?? '' }
    };
  },
  parseHTML() {
    return [{ tag: 'img[data-image-id]' }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(InlineImageView);
  }
});

const DescriptionAlignment = TextAlign.extend({
  addGlobalAttributes() {
    return [{
      types: this.options.types,
      attributes: {
        textAlign: {
          default: 'left',
          parseHTML: element => {
            const value = element.getAttribute('data-align') ?? '';
            return this.options.alignments.includes(value) ? value : 'left';
          },
          renderHTML: attributes => this.options.alignments.includes(attributes.textAlign) && attributes.textAlign !== 'left'
            ? { 'data-align': attributes.textAlign }
            : {}
        }
      }
    }];
  }
});

const DescriptionHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: 'harvest',
        parseHTML: element => element.getAttribute('data-highlight') ?? 'harvest',
        renderHTML: attributes => ({ 'data-highlight': attributes.color })
      }
    };
  }
});

const extensions = [
  StarterKit.configure({
    heading: { levels: [3, 4] },
    horizontalRule: false,
    link: {
      openOnClick: false,
      autolink: false,
      linkOnPaste: false,
      isAllowedUri: (href, context) => context.defaultValidate(href) && validLink(href),
      HTMLAttributes: { target: null, rel: null }
    }
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  DescriptionAlignment.configure({ types: ['heading', 'paragraph'] }),
  DescriptionHighlight.configure({ multicolor: true }),
  Subscript,
  Superscript,
  InlineImage
];

function ToolbarButton({ label, icon: Icon, pressed, expanded, disabled, onClick }: {
  label: string;
  icon: LucideIcon;
  pressed?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="tiptap-button"
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      data-active-state={pressed || expanded ? 'on' : 'off'}
      onMouseDown={e => e.preventDefault()}
      onClick={onClick}
    >
      <Icon className="tiptap-button-icon" aria-hidden="true" />
    </button>
  );
}

function moveToolbarFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { key, currentTarget, target } = event;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  const buttons = Array.from(currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  const current = buttons.indexOf(target as HTMLButtonElement);
  if (current < 0) return;
  event.preventDefault();
  const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1
    : (current + (key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
}

function MainToolbarContent({ linkOpen, highlightOpen, onLinkClick, onHighlightClick, onImageClick }: {
  linkOpen: boolean;
  highlightOpen: boolean;
  onLinkClick: () => void;
  onHighlightClick: () => void;
  onImageClick: () => void;
}) {
  const { editor } = useCurrentEditor();
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => current && {
      undo: current.can().undo(),
      redo: current.can().redo(),
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      strike: current.isActive('strike'),
      underline: current.isActive('underline'),
      code: current.isActive('code'),
      blockquote: current.isActive('blockquote'),
      codeBlock: current.isActive('codeBlock'),
      highlight: current.isActive('highlight'),
      sup: current.isActive('superscript'),
      sub: current.isActive('subscript'),
      heading: current.isActive('heading', { level: 3 }),
      subheading: current.isActive('heading', { level: 4 }),
      bullets: current.isActive('bulletList'),
      numbered: current.isActive('orderedList'),
      tasks: current.isActive('taskList'),
      align: ALIGNMENT.find(({ value }) => current.isActive({ textAlign: value }))?.value,
      link: current.isActive('link')
    }
  });
  if (!editor || !state) return null;
  return (
    <div className="tiptap-toolbar" role="toolbar" aria-label="Formatting tools" onKeyDown={moveToolbarFocus}>
      <div className="tiptap-toolbar-group" role="group" aria-label="History">
        <ToolbarButton label="Undo" icon={Undo2} disabled={!state.undo} onClick={() => editor.chain().focus().undo().run()} />
        <ToolbarButton label="Redo" icon={Redo2} disabled={!state.redo} onClick={() => editor.chain().focus().redo().run()} />
      </div>
      <span className="tiptap-toolbar-separator" aria-hidden="true" />
      <div className="tiptap-toolbar-group" role="group" aria-label="Headings and lists">
        <ToolbarButton label="Heading" icon={Heading3} pressed={state.heading} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} />
        <ToolbarButton label="Subheading" icon={Heading4} pressed={state.subheading} onClick={() => editor.chain().focus().toggleHeading({ level: 4 }).run()} />
        <ToolbarButton label="Bulleted list" icon={List} pressed={state.bullets} onClick={() => editor.chain().focus().toggleBulletList().run()} />
        <ToolbarButton label="Numbered list" icon={ListOrdered} pressed={state.numbered} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
        <ToolbarButton label="Task list" icon={ListTodo} pressed={state.tasks} onClick={() => editor.chain().focus().toggleTaskList().run()} />
        <ToolbarButton label="Blockquote" icon={Quote} pressed={state.blockquote} onClick={() => editor.chain().focus().toggleBlockquote().run()} />
        <ToolbarButton label="Code block" icon={SquareCode} pressed={state.codeBlock} onClick={() => editor.chain().focus().toggleCodeBlock().run()} />
      </div>
      <span className="tiptap-toolbar-separator" aria-hidden="true" />
      <div className="tiptap-toolbar-group" role="group" aria-label="Text formatting">
        <ToolbarButton label="Bold" icon={Bold} pressed={state.bold} onClick={() => editor.chain().focus().toggleBold().run()} />
        <ToolbarButton label="Italic" icon={Italic} pressed={state.italic} onClick={() => editor.chain().focus().toggleItalic().run()} />
        <ToolbarButton label="Strikethrough" icon={Strikethrough} pressed={state.strike} onClick={() => editor.chain().focus().toggleStrike().run()} />
        <ToolbarButton label="Inline code" icon={Code} pressed={state.code} onClick={() => editor.chain().focus().toggleCode().run()} />
        <ToolbarButton label="Underline" icon={Underline} pressed={state.underline} onClick={() => editor.chain().focus().toggleUnderline().run()} />
        <ToolbarButton label="Highlight" icon={Highlighter} pressed={state.highlight} expanded={highlightOpen} onClick={onHighlightClick} />
        <ToolbarButton label={state.link ? 'Edit link' : 'Add link'} icon={Link2} expanded={linkOpen} onClick={onLinkClick} />
      </div>
      <span className="tiptap-toolbar-separator" aria-hidden="true" />
      <div className="tiptap-toolbar-group" role="group" aria-label="Scripts">
        <ToolbarButton label="Superscript" icon={SuperscriptIcon} pressed={state.sup} onClick={() => editor.chain().focus().toggleSuperscript().run()} />
        <ToolbarButton label="Subscript" icon={SubscriptIcon} pressed={state.sub} onClick={() => editor.chain().focus().toggleSubscript().run()} />
      </div>
      <span className="tiptap-toolbar-separator" aria-hidden="true" />
      <div className="tiptap-toolbar-group" role="group" aria-label="Alignment">
        {ALIGNMENT.map(({ icon, label, value }) => (
          <ToolbarButton key={value} label={label} icon={icon} pressed={state.align === value} onClick={() => editor.chain().focus().setTextAlign(value).run()} />
        ))}
      </div>
      <span className="tiptap-toolbar-separator" aria-hidden="true" />
      <div className="tiptap-toolbar-group" role="group" aria-label="Insert">
        <ToolbarButton label="Add image" icon={ImagePlus} onClick={onImageClick} />
      </div>
    </div>
  );
}

export function SimpleEditor({ id, eventId, files, plainText, html, error, onChange, onImage }: {
  id: string;
  eventId?: string;
  files: Record<string, File>;
  plainText: string;
  html?: string;
  error?: string;
  onChange: (html: string) => void;
  onImage: (id: string, file: File) => void;
}) {
  const [initial] = useState(() => html ?? textAsParagraphs(plainText));
  const [link, setLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState('');
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [imageError, setImageError] = useState('');
  const linkInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const linkOpen = link !== null;
  const editor = useEditor({
    immediatelyRender: true,
    extensions,
    content: initial,
    editorProps: {
      attributes: {
        id,
        class: 'simple-editor',
        role: 'textbox',
        'aria-labelledby': `${id}-label`,
        'aria-multiline': 'true',
        'aria-placeholder': 'What should people expect?'
      }
    },
    onUpdate: ({ editor: current }) => onChange(current.isEmpty ? '' : current.getHTML())
  });
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => current && {
      empty: current.isEmpty,
      link: current.isActive('link')
    }
  });

  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute('aria-invalid', String(!!error));
    if (error) editor.view.dom.setAttribute('aria-describedby', `${id}-error`);
    else editor.view.dom.removeAttribute('aria-describedby');
  }, [editor, error, id]);

  useEffect(() => {
    if (linkOpen) linkInput.current?.focus();
  }, [linkOpen]);

  const closeLink = () => {
    setLink(null);
    setLinkError('');
    editor?.commands.focus();
  };

  const applyLink = () => {
    if (!editor || link === null) return;
    const href = link.trim();
    if (!validLink(href)) {
      setLinkError('Enter an HTTPS, HTTP, or mailto link.');
      return;
    }
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !active?.link) {
      chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      chain.extendMarkRange('link').setLink({ href }).run();
    }
    closeLink();
  };

  const insertImage = (file: File) => {
    if (!editor) return;
    if (!IMAGE_TYPES.includes(file.type) || !file.size || file.size > 2_000_000) {
      setImageError('Choose a JPEG, PNG, or WebP image up to 2 MB.');
      return;
    }
    let count = 0;
    editor.state.doc.descendants(node => {
      if (node.type.name === 'image') count++;
    });
    if (count >= DESCRIPTION_IMAGE_LIMIT) {
      setImageError(`Use up to ${DESCRIPTION_IMAGE_LIMIT} description images.`);
      return;
    }
    setImageError('');
    const imageId = crypto.randomUUID();
    const alt = file.name.replace(/\.[^.]+$/, '').slice(0, 120);
    onImage(imageId, file);
    editor.chain().focus().insertContent({ type: 'image', attrs: { imageId, alt } }).run();
  };

  return (
    <div className="field">
      <span className="label" id={`${id}-label`}>Description</span>
      <div className="simple-editor-wrapper" data-invalid={!!error}>
        <EditorContext.Provider value={{ editor }}>
          <MainToolbarContent
            linkOpen={linkOpen}
            highlightOpen={highlightOpen}
            onLinkClick={() => {
              setHighlightOpen(false);
              if (linkOpen) closeLink();
              else setLink(editor?.getAttributes('link').href ?? '');
            }}
            onHighlightClick={() => {
              setLink(null);
              setLinkError('');
              setHighlightOpen(open => !open);
            }}
            onImageClick={() => imageInput.current?.click()}
          />
          {highlightOpen && (
            <div className="description-link row" role="group" aria-label="Highlight color">
              {HIGHLIGHT_COLORS.map(({ label, value }) => (
                <button
                  key={value}
                  className="btn btn-sm highlight-swatch"
                  data-highlight={value}
                  type="button"
                  onClick={() => {
                    editor?.chain().focus().setHighlight({ color: value }).run();
                    setHighlightOpen(false);
                  }}
                >
                  {label}
                </button>
              ))}
              <button className="btn btn-sm" type="button" onClick={() => {
                editor?.chain().focus().unsetHighlight().run();
                setHighlightOpen(false);
              }}>Remove highlight</button>
            </div>
          )}
          {link !== null && (
            <div className="description-link field">
              <label htmlFor={`${id}-link`}>Link address</label>
              <input
                ref={linkInput}
                id={`${id}-link`}
                type="text"
                inputMode="url"
                value={link}
                placeholder="https://"
                onChange={e => { setLink(e.target.value); setLinkError(''); }}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); applyLink(); }
                  if (e.key === 'Escape') { e.preventDefault(); closeLink(); }
                }}
                aria-invalid={!!linkError}
                aria-describedby={linkError ? `${id}-link-error` : undefined}
              />
              {linkError && <p id={`${id}-link-error`} className="err" role="alert">{linkError}</p>}
              <div className="row">
                <button className="btn btn-sm btn-primary" type="button" onClick={applyLink}>Apply link</button>
                {active?.link && (
                  <button className="btn btn-sm" type="button" onClick={() => { editor?.chain().focus().extendMarkRange('link').unsetLink().run(); closeLink(); }}>
                    Remove link
                  </button>
                )}
                <button className="btn btn-sm" type="button" onClick={closeLink}>Cancel</button>
              </div>
            </div>
          )}
          <input
            ref={imageInput}
            type="file"
            accept={IMAGE_TYPES.join(',')}
            hidden
            aria-label="Choose inline image"
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) insertImage(file);
            }}
          />
          <ImageFiles.Provider value={{ eventId, files }}>
            <EditorContent className="event-description simple-editor-content" data-empty={!!active?.empty} editor={editor} />
          </ImageFiles.Provider>
        </EditorContext.Provider>
      </div>
      {error && <p id={`${id}-error`} className="err" role="alert">{error}</p>}
      {imageError && <p className="err" role="alert">{imageError}</p>}
    </div>
  );
}
