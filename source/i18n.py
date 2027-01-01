"""Finds and translates the text inside the JavaScript sources, so the French site is built from the same code as the English one.

source/fr.json holds, for each source file, the French for each piece of English text, written exactly as in the code: a string without its
quotes, or a whole `template` with its ${...} parts. A build stops if text a visitor could read has no French, or if a translation no longer
matches anything, so the two languages cannot drift apart. Text that is the same in both languages, or is not for people, is listed under "same".
"""
import re

_REGEX_AFTER = set("(,=:[!&|?{};+-*%~^<>\n")
_REGEX_WORDS = {"return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "await", "yield"}


def _template_end(s, i):
    """The place just after a template literal that starts at s[i], stepping over the code inside ${...}."""
    i += 1
    while i < len(s):
        c = s[i]
        if c == "\\":
            i += 2
        elif c == "`":
            return i + 1
        elif c == "$" and s[i + 1:i + 2] == "{":
            i = _code_end(s, i + 2)
        else:
            i += 1
    raise ValueError("unterminated template")


def _string_end(s, i):
    q = s[i]
    i += 1
    while s[i] != q:
        i += 2 if s[i] == "\\" else 1
    return i + 1


def _regex_end(s, i):
    i += 1
    in_class = False
    while in_class or s[i] != "/":
        if s[i] == "\\":
            i += 1
        elif s[i] == "[":
            in_class = True
        elif s[i] == "]":
            in_class = False
        i += 1
    return i + 1


def _tokens(s, i=0, depth=None):
    """Yields (start, end, kind) for each string and template. With a depth, stops at the } that closes it."""
    before = "\n"   # the last thing that was not a space or a comment: decides whether / starts a pattern or divides
    while i < len(s):
        c = s[i]
        if c in " \t\r\n":
            i += 1
            continue
        if c == "/" and s[i + 1:i + 2] == "/":
            j = s.find("\n", i)
            i = len(s) if j < 0 else j
            continue
        if c == "/" and s[i + 1:i + 2] == "*":
            i = s.index("*/", i) + 2
            continue
        if c in "\"'":
            j = _string_end(s, i)
            yield i, j, "string"
            i, before = j, '"'
        elif c == "`":
            j = _template_end(s, i)
            yield i, j, "template"
            i, before = j, '"'
        elif c == "/" and (before in _REGEX_AFTER or before in _REGEX_WORDS):
            i, before = _regex_end(s, i), "/r"
        elif c.isalnum() or c in "_$":
            m = re.compile(r"[\w$]+").match(s, i)
            i, before = m.end(), m.group()
        else:
            if depth is not None:
                if c == "{":
                    depth += 1
                elif c == "}":
                    if depth == 0:
                        yield i + 1, i + 1, "end"
                        return
                    depth -= 1
            i, before = i + 1, c


def _code_end(s, i):
    for start, _, kind in _tokens(s, i, 0):
        if kind == "end":
            return start
    raise ValueError("unterminated ${")


def literals(source):
    """Every string and template in the source, as (start, end, text without its quotes), a template before the strings inside it."""
    for start, end, kind in _tokens(source):
        yield start, end, source[start + 1:end - 1]
        if kind == "template":
            yield from _inside(source, start + 1, end - 1)


def without_indents(source):
    """The same code with the spaces in front of each line taken out, which a visitor would otherwise wait for. Lines stay lines, and text
    inside a `template` keeps every space."""
    out, at = [], 0
    for start, end, kind in _tokens(source):
        if kind == "template":
            out += [re.sub(r"(?m)^ +", "", source[at:start]) if at == 0 else re.sub(r"\n +", "\n", source[at:start]), source[start:end]]
            at = end
    return "".join(out) + re.sub(r"\n +", "\n", source[at:])


def _inside(s, i, end):
    while i < end:
        if s[i] == "\\":
            i += 2
        elif s[i] == "$" and s[i + 1:i + 2] == "{":
            stop = _code_end(s, i + 2)
            for a, b, t in literals(s[i + 2:stop - 1]):
                yield a + i + 2, b + i + 2, t
            i = stop
        else:
            i += 1


# ---------------------------------------------------------------- what counts as text for people

_NOT_TEXT_KEY = re.compile(r"(class|id|type|for|href|rel|role|viewBox|d|cat|icon|style|keys|preserveAspectRatio|autocomplete|inputmode|contentEditable|mimeType|xmlns[:\w]*)[\"']?:\s*$")
_NOT_TEXT_CALL = re.compile(r"(querySelector(All)?|closest|matches|getElementById|\$|createElement|createElementNS|addEventListener|getAttribute|setAttribute|removeAttribute|hasAttribute|PDFName\.of|N|toggle|add|remove|contains|getContext|includes|startsWith|endsWith|split|indexOf|replace|get|has|lookup|console\.\w+|ic)\($")


def readable(text, before):
    """Whether a string looks like words a visitor could read. It errs on the side of yes: the rest is listed under "same" in fr.json."""
    body = re.sub(r"\$\{(?:[^{}]|\{[^{}]*\})*\}", " ", text)
    if not re.search(r"[A-Za-z]{2}", body) or _NOT_TEXT_KEY.search(before):
        return False
    if _NOT_TEXT_CALL.search(before) and not re.search(r" [a-z]+ ", body):
        return False
    if re.fullmatch(r"\s*[a-z0-9_#.:/*+-]+\s*", body):
        return False
    return bool(re.search(r"[A-Za-z][a-z]+[ ,.'’:]+[A-Za-z(\"]", body) or re.match(r"\s*[A-Z][a-z]+", body) or re.match(r"\s+[a-z]{2,}", body) or re.search(r"[a-z]{2,}\s+$", body))


class Translation:
    """fr.json: "files" maps file to {English: French}; "context" is a list of [file, code just before the string, English, French]
    for words that mean different things in different places; "same" lists, by file, text that is left as it is."""

    def __init__(self, table):
        self.files, self.context, self.same = table["files"], table["context"], {f: set(x) for f, x in table["same"].items()}
        self.html, self.site = table["html"], table["site"]
        self.used, self.missing = set(), []

    def _find(self, file, text, before):
        for i, (f, ctx, english, french) in enumerate(self.context):
            if f == file and english == text and before.endswith(ctx):
                self.used.add(("context", i))
                return french
        french = self.files.get(file, {}).get(text)
        if french is not None:
            self.used.add((file, text))
        return french

    def _inside(self, template, file):
        """The code inside a French template can still hold English strings with French of their own."""
        out, at = [], 0
        for start, end, text in list(literals("`" + template + "`"))[1:]:
            french = self._find(file, text, re.sub(r"\s+", " ", template[max(0, start - 61):start - 1]))
            if start - 1 < at or french is None:
                continue
            out += [template[at:start], french if template[start - 1] == "`" else french.replace(template[start - 1], "\\" + template[start - 1])]
            at = end - 2
        return "".join(out) + template[at:]

    def javascript(self, source, file):
        out, at = [], 0
        for start, end, text in literals(source):
            if start < at:   # inside something already replaced
                continue
            before = source[max(0, start - 60):start]
            french = self._find(file, text, re.sub(r"\s+", " ", before))
            if french is None:
                if text not in self.same.get(file, ()) and readable(text, before):
                    self.missing.append(f"{file}: {text[:100]}")
                continue
            quote = source[start]
            if quote == "`":
                french = self._inside(french, file)
            else:
                french = french.replace(quote, "\\" + quote)
            out += [source[at:start], quote, french, quote]
            at = end
        # numbers and dates as they are written in French Canada, whatever the browser's own language is
        text = "".join(out) + source[at:]
        text = re.sub(r'(toLocale(?:Date|Time)?String\()(?:"en-US"|undefined|(?=\)))', r'\1"fr-CA"', text)
        return text.replace("RelativeTimeFormat(undefined", 'RelativeTimeFormat("fr-CA"')

    def markup(self, source):
        """The page around the scripts: each piece of English is replaced where it stands, the longest first."""
        rx = re.compile("|".join(re.escape(x) for x in sorted(self.html, key=len, reverse=True)))
        found = set()
        source = rx.sub(lambda m: found.add(m.group()) or self.html[m.group()], source)
        gone = set(self.html) - found
        if gone:
            raise ValueError("fr.json, html: no longer in head.html: " + "; ".join(sorted(gone))[:400])
        return source

    def text(self, english):
        """A sentence that build.py itself writes into pages."""
        if english not in self.site:
            raise ValueError(f"fr.json, site: no French for: {english[:100]}")
        self.used.add(("site", english))
        return self.site[english]

    def problems(self):
        """Text without a translation, and translations of text that is gone."""
        unused = [f"{f}: {t[:100]}" for f, x in self.files.items() for t in x if (f, t) not in self.used]
        unused += [f"{c[0]}: {c[1]} {c[2][:80]}" for i, c in enumerate(self.context) if ("context", i) not in self.used]
        return self.missing, unused
