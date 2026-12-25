/** The one stylesheet of the pages. Like the new tab: the system's fonts, and black and white. */
export const style = `
:root {
  color-scheme: light dark;
  --bg: #fff;
  --fg: #111;
  --quiet: #595959;
  --line: #767676;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111;
    --fg: #fff;
    --quiet: #b3b3b3;
    --line: #8c8c8c;
  }
}
* {
  box-sizing: border-box;
}
body {
  max-width: 40rem;
  margin: 0 auto;
  padding: clamp(1.5rem, 6vw, 4rem) 1.25rem;
  background: var(--bg);
  color: var(--fg);
  font: 1rem/1.6 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  overflow-wrap: anywhere;
}
h1,
h2 {
  font-weight: 500;
  line-height: 1.25;
}
h1 {
  margin: 0 0 1.5rem;
  font-size: 2rem;
}
h2 {
  margin: 2.5rem 0 0.5rem;
  font-size: 1.25rem;
}
h3 {
  margin: 1.75rem 0 0.5rem;
  font-size: 1rem;
  font-weight: 600;
}
p,
ul {
  margin: 0 0 0.75rem;
}
ul {
  padding-left: 1.25rem;
}
li + li {
  margin-top: 0.375rem;
}
a {
  color: inherit;
  text-underline-offset: 0.2em;
}
a:focus-visible {
  outline: 2px solid;
  outline-offset: 3px;
}
.notice {
  margin-bottom: 2rem;
  padding: 0.75rem 1rem;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
}
.quiet {
  color: var(--quiet);
  font-size: 0.875rem;
}
footer {
  margin-top: 3.5rem;
  padding-top: 1rem;
  border-top: 1px solid var(--line);
}
nav ul {
  display: flex;
  flex-wrap: wrap;
  gap: 0 1.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
nav li + li {
  margin-top: 0;
}
nav a {
  display: inline-block;
  padding: 0.5rem 0;
}
[aria-current] {
  text-decoration: none;
}
`
