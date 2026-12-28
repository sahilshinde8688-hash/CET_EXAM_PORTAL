import katex from 'katex';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';

import type { AppPalette } from '@/constants/theme';
import type { AssignedExamQuestion } from '@/services/apiClient';

const MATH_DELIMITERS = /\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;
const BARE_LATEX_PATTERNS = [
  /\\(?:d?frac|tfrac)\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g,
  /\\sqrt(?:\[[^\]]+\])?\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g,
  /\\(?:sin|cos|tan|cot|sec|csc|log|ln)\s*(?:\^\s*(?:\{[^{}]*\}|[A-Za-z0-9]))?\s*(?:\\left\s*[(\[][\s\S]*?\\right\s*[)\]]|\([^()\n]*\)|\{[^{}]*\}|[A-Za-z0-9])/g,
  /\\left\s*[(\[{|.][\s\S]*?\\right\s*[)\]}|.]/g,
  /\\begin\{(?:pmatrix|bmatrix|vmatrix|Vmatrix|matrix|Bmatrix|cases|aligned)\}[\s\S]*?\\end\{(?:pmatrix|bmatrix|vmatrix|matrix|Bmatrix|cases|aligned)\}/g,
  /\\(?:alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|sigma|tau|phi|psi|omega|Delta|Omega|infty|times|cdot|div|pm|mp|le|ge|ne|approx|equiv|to|partial|nabla|int|sum|prod)\b/g,
  /[A-Za-z0-9]\s*[\^_]\s*(?:\{(?:[^{}]|\{[^{}]*\})*\}|[A-Za-z0-9]+)/g,
];

type MathPart = { start: number; end: number; latex: string; display: boolean };

function decodeEntities(value: string): string {
  let decoded = value;
  for (let pass = 0; pass < 2; pass += 1) {
    decoded = decoded
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'");
  }
  return decoded;
}

function plainQuestionText(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') {
    if (value && typeof value === 'object' && 'text' in value) {
      return plainQuestionText(value.text);
    }
    return '';
  }

  return decodeEntities(value)
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<\/?(?:p|br|div|span|b|strong|i|em|u|s|sub|sup|ul|ol|li|blockquote|table|thead|tbody|tfoot|tr|th|td|hr|h[1-6]|pre|code|img|math|mrow|mi|mn|mo|mfrac|msqrt|mroot|msup|msub|msubsup|mfenced|mtable|mtr|mtd|mtext|mspace|mstyle|semantics|annotation)\b[^>]*>/gi, '')
    .trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderMath(latex: string, display: boolean): string {
  try {
    return katex.renderToString(latex.trim(), {
      displayMode: display,
      output: 'htmlAndMathml',
      strict: 'ignore',
      throwOnError: false,
      trust: false,
    });
  } catch {
    return `<span class="math-fallback">${escapeHtml(latex)}</span>`;
  }
}

function renderPlainText(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

function renderBareLatex(value: string): string {
  const expression = value.trim();
  const hasMathSyntax = /(?:\\[a-zA-Z]+|[\^_{}=+*/<>]|[∫∑∏√])/.test(expression);
  const withoutCommands = expression
    .replace(/\\(?:begin|end)\{[^}]+\}/g, '')
    .replace(/\\[a-zA-Z]+/g, '');

  if (
    expression
    && hasMathSyntax
    && !/[a-zA-Z]{3,}/.test(withoutCommands)
    && !/^(?:\\\[|\\\(|\${1,2})/.test(expression)
  ) {
    return renderMath(expression, /[\r\n]/.test(expression));
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const pattern of BARE_LATEX_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of value.matchAll(pattern)) {
      const start = match.index ?? 0;
      ranges.push({ start, end: start + match[0].length });
    }
  }

  ranges.sort((left, right) => left.start - right.start || right.end - left.end);
  const selected: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const previous = selected[selected.length - 1];
    if (previous && range.start < previous.end) continue;
    selected.push(range);
  }

  let output = '';
  let offset = 0;
  for (const range of selected) {
    output += renderPlainText(value.slice(offset, range.start));
    output += renderMath(value.slice(range.start, range.end), false);
    offset = range.end;
  }
  return output + renderPlainText(value.slice(offset));
}

function renderContent(value: unknown): string {
  const text = plainQuestionText(value);
  let output = '';
  let offset = 0;
  MATH_DELIMITERS.lastIndex = 0;

  for (const match of text.matchAll(MATH_DELIMITERS)) {
    const start = match.index ?? 0;
    output += renderBareLatex(text.slice(offset, start));
    output += renderMath(match[1] ?? match[2] ?? match[3] ?? match[4] ?? '', match[1] !== undefined || match[2] !== undefined);
    offset = start + match[0].length;
  }

  return output + renderBareLatex(text.slice(offset));
}

function safeImageUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function buildHtml(
  question: AssignedExamQuestion,
  colors: AppPalette,
  initialSelection: number | undefined,
  textScale: number,
): string {
  const imageUrl = safeImageUrl(question.imageUrl);
  const image = imageUrl
    ? `<img class="question-image" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(question.imageAltText || 'Question image')}" onload="postHeight()" />`
    : '';
  const options = question.options.map((option, index) => {
    const selected = initialSelection === index;
    return `<button type="button" class="option${selected ? ' selected' : ''}" role="radio" aria-checked="${selected}" onclick="selectOption(${index})"><span class="letter">${String.fromCharCode(65 + index)}</span><span class="option-content">${renderContent(option)}</span><span class="check">${selected ? '&#10003;' : ''}</span></button>`;
  }).join('');
  const katexCssUrl = `https://cdn.jsdelivr.net/npm/katex@${katex.version}/dist/katex.min.css`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net data:; img-src https: data:; script-src 'unsafe-inline'" />
<link rel="stylesheet" href="${katexCssUrl}" />
<style>
*{box-sizing:border-box;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
html,body{margin:0;padding:0;background:transparent;color:${colors.text};font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:${16 * textScale}px;line-height:1.55}
.question{padding:16px;background:${colors.surface};border:1px solid ${colors.border};border-radius:16px;font-size:${18 * textScale}px;font-weight:600;overflow-wrap:anywhere}
.question-image{display:block;max-width:100%;max-height:260px;object-fit:contain;margin:14px auto 0}
.options-title{margin:18px 0 8px;font-size:14px;font-weight:800}
.options{display:flex;flex-direction:column;gap:8px}
.option{width:100%;min-height:54px;padding:10px 12px;display:flex;align-items:center;gap:10px;text-align:left;color:${colors.text};background:${colors.surface};border:1px solid ${colors.border};border-radius:14px;font:inherit;font-size:${14 * textScale}px}
.option.selected{background:${colors.accentSoft};border:2px solid ${colors.accent};font-weight:700}
.letter{width:30px;height:30px;flex:0 0 30px;display:flex;align-items:center;justify-content:center;border-radius:10px;background:${colors.background};color:${colors.muted};font-size:12px;font-weight:800}
.selected .letter{background:${colors.accent};color:${colors.onAccent}}
.option-content{flex:1;min-width:0}
.check{color:${colors.accent};font-weight:900}
.katex-display{overflow-x:auto;overflow-y:hidden;padding:4px 0}
.math-fallback{font-family:monospace;font-size:14px}
body{padding-bottom:4px}
</style>
</head>
<body>
<main>
<div class="question">${renderContent(question.text)}${image}</div>
<div class="options-title">Choose one answer</div>
<div class="options" role="radiogroup">${options}</div>
</main>
<script>
function postHeight(){var height=Math.max(document.body.scrollHeight,document.documentElement.scrollHeight);if(window.ReactNativeWebView){window.ReactNativeWebView.postMessage('height:'+height)}}
function updateSelected(index,notify){document.querySelectorAll('.option').forEach(function(option,position){var selected=position===index;option.classList.toggle('selected',selected);option.setAttribute('aria-checked',String(selected));option.querySelector('.check').textContent=selected?'✓':''});if(notify&&window.ReactNativeWebView){window.ReactNativeWebView.postMessage('answer:'+index)}postHeight()}
function selectOption(index){updateSelected(index,true)}
function setSelected(index){updateSelected(index,false);return true}
function clearSelected(){document.querySelectorAll('.option').forEach(function(option){option.classList.remove('selected');option.setAttribute('aria-checked','false');option.querySelector('.check').textContent=''});postHeight();return true}
document.addEventListener('contextmenu',function(event){event.preventDefault()})
document.addEventListener('copy',function(event){event.preventDefault();if(window.ReactNativeWebView){window.ReactNativeWebView.postMessage('integrity:copy_detected')}})
document.addEventListener('cut',function(event){event.preventDefault()})
document.addEventListener('paste',function(event){event.preventDefault()})
document.addEventListener('selectstart',function(event){event.preventDefault()})
window.addEventListener('load',function(){postHeight();setTimeout(postHeight,250);setTimeout(postHeight,1000);if(window.ResizeObserver){new ResizeObserver(postHeight).observe(document.body)}})
</script>
</body>
</html>`;
}

export function MathQuestionContent({
  question,
  selectedIndex,
  colors,
  textScale = 1,
  onSelect,
  onCopyAttempt,
}: {
  question: AssignedExamQuestion;
  selectedIndex: number | undefined;
  colors: AppPalette;
  textScale?: number;
  onSelect: (optionIndex: number) => void;
  onCopyAttempt: () => void;
}) {
  const webView = useRef<WebView<{}>>(null);
  const ready = useRef(false);
  const [height, setHeight] = useState(420);
  const initialSelection = useRef(selectedIndex);
  const html = useMemo(
    () => buildHtml(question, colors, initialSelection.current, textScale),
    [colors, question, textScale],
  );

  useEffect(() => {
    if (ready.current) {
      webView.current?.injectJavaScript(
        selectedIndex === undefined
          ? 'clearSelected();true;'
          : `setSelected(${selectedIndex});true;`,
      );
    }
  }, [selectedIndex]);

  const handleMessage = (event: WebViewMessageEvent) => {
    const message = event.nativeEvent.data;
    if (message.startsWith('answer:')) {
      const optionIndex = Number(message.slice('answer:'.length));
      if (Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex < question.options.length) {
        onSelect(optionIndex);
      }
      return;
    }
    if (message === 'integrity:copy_detected') {
      onCopyAttempt();
      return;
    }
    if (message.startsWith('height:')) {
      const nextHeight = Number(message.slice('height:'.length));
      if (Number.isFinite(nextHeight) && nextHeight >= 100 && nextHeight <= 12_000) {
        setHeight((current) => current === nextHeight ? current : nextHeight);
      }
    }
  };

  return (
    <WebView<{}>
      ref={webView}
      source={{ html, baseUrl: 'https://cetnova.local' }}
      originWhitelist={['https://*']}
      javaScriptEnabled
      domStorageEnabled={false}
      scrollEnabled={false}
      bounces={false}
      automaticallyAdjustContentInsets={false}
      setSupportMultipleWindows={false}
      onMessage={handleMessage}
      onLoadEnd={() => {
        ready.current = true;
        webView.current?.injectJavaScript(
          selectedIndex === undefined
            ? 'clearSelected();true;'
            : `setSelected(${selectedIndex});true;`,
        );
      }}
      onError={() => setHeight(160)}
      style={[styles.webView, { height }]}
    />
  );
}

const styles = StyleSheet.create({
  webView: { width: '100%', backgroundColor: 'transparent' },
});
