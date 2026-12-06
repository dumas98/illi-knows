import { convert } from 'html-to-text';
import sanitizeHtml from 'sanitize-html';

export const DESCRIPTION_LIMIT = 5_000;
export const DESCRIPTION_HTML_LIMIT = 30_000;
export const DESCRIPTION_IMAGE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ALIGNMENTS = ['left', 'center', 'right', 'justify'];
const HIGHLIGHTS = ['orange', 'harvest', 'storm'];

export function descriptionImageIds(html: string | null): string[] {
  return [...(html ?? '').matchAll(/<img\b[^>]*\sdata-image-id="([^"]+)"/g)].map(match => match[1]!);
}

type CleanTag = { tagName: string; attribs: Record<string, string> };

function safeAlignment(tagName: string, attribs: Record<string, string>): CleanTag {
  const alignment = attribs['data-align'];
  return { tagName, attribs: alignment && ALIGNMENTS.includes(alignment) ? { 'data-align': alignment } : {} };
}

export function cleanEventDescription(html: string) {
  const clean = sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'strong', 'em', 'u', 's', 'code', 'pre', 'blockquote', 'mark', 'sup', 'sub', 'h3', 'h4', 'ul', 'ol', 'li', 'a', 'div', 'img'],
    allowedAttributes: {
      a: ['href'], ol: ['start'], p: ['data-align'], h3: ['data-align'], h4: ['data-align'],
      mark: ['data-highlight'], ul: ['data-type'], li: ['data-type', 'data-checked'],
      img: ['data-image-id', 'alt']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      p: safeAlignment,
      h3: safeAlignment,
      h4: safeAlignment,
      ul: (tagName, attribs): CleanTag => ({ tagName, attribs: attribs['data-type'] === 'taskList' ? { 'data-type': 'taskList' } : {} }),
      li: (tagName, attribs): CleanTag => ({
        tagName,
        attribs: attribs['data-type'] === 'taskItem'
          ? { 'data-type': 'taskItem', 'data-checked': String(attribs['data-checked'] === 'true') }
          : {}
      }),
      mark: (tagName, attribs): CleanTag => {
        const color = attribs['data-highlight'];
        return { tagName, attribs: color && HIGHLIGHTS.includes(color) ? { 'data-highlight': color } : {} };
      },
      img: (tagName, attribs): CleanTag => {
        const id = attribs['data-image-id'];
        return {
          tagName,
          attribs: id && DESCRIPTION_IMAGE_ID.test(id)
            ? { 'data-image-id': id, alt: (attribs.alt ?? '').slice(0, 120) }
            : {}
        };
      }
    },
    exclusiveFilter: frame => frame.tag === 'img' && !frame.attribs['data-image-id']
  });
  const text = convert(clean, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'h3', options: { uppercase: false } },
      { selector: 'h4', options: { uppercase: false } }
    ]
  }).trim();
  return { description: text, descriptionHtml: text || descriptionImageIds(clean).length ? clean : null };
}
