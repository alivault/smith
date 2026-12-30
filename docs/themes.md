# Your own themes

A theme is a JSON file with colors. Put it in the `themes` folder of the data
directory of your hub (`~/.smith/themes/ocean.json`), and it shows in
**Settings → Theme** in all your browsers. Smith follows the folder: an open
page shows each change at once. Delete the file to remove the theme.

You do not have to write it yourself. Ask an agent on the hub: "make me a theme
from this screenshot", or "Everforest, but with a pink accent".

```json
{
  "name": "Ocean",
  "description": "Deep blue and sand.",
  "light": {
    "background": "#f4f8fa",
    "foreground": "#1d3440",
    "accent": "#0f7fae"
  },
  "dark": {
    "background": "#0b1a24",
    "foreground": "#d5e3ea",
    "accent": "#4fb3d9"
  }
}
```

- The file name has small letters, digits and `-`.
- Give `light`, `dark`, or both. With both, the theme can follow the system.
- Colors are hex (`#1a2b3c` or `#abc`). There is no CSS and no code in a theme,
  so a file from someone else is safe.
- `background`, `foreground` and `accent` are enough. Smith works out the
  others, light or dark enough to read. A color that you give stays as it is;
  Settings tells you when text is hard to read.

## Other colors

| Color                                                                                                                                     | For                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `card`                                                                                                                                    | menus, dialogs, the composer                              |
| `primary`                                                                                                                                 | your messages and the main buttons, with white text on it |
| `primary-text`                                                                                                                            | the accent as text, links and icons                       |
| `muted`, `muted-foreground`                                                                                                               | quiet areas and quiet text                                |
| `sidebar-accent`                                                                                                                          | the current row of a list                                 |
| `border`                                                                                                                                  | lines                                                     |
| `success`, `warning`, `danger`                                                                                                            | what runs, warnings, errors                               |
| `inline-code-foreground`                                                                                                                  | code in a sentence                                        |
| `code-comment`, `code-keyword`, `code-string`, `code-number`, `code-title`, `code-meta`, `code-variable`, `code-symbol`, `code-selection` | code                                                      |
