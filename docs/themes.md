# Your own themes

A theme is a JSON file with colors. Put it in the `themes` folder of the data
directory of your hub (`~/.smith/themes/lagoon.json`), and it shows in
**Settings → Theme** in all your browsers. Smith follows the folder: an open
page shows each change at once. Delete the file to remove the theme.

You do not have to write it yourself. Ask an agent on the hub: "make me a theme
from this screenshot", or "Everforest, but with a pink accent".

```json
{
  "name": "Lagoon",
  "description": "Deep teal and coral.",
  "light": {
    "background": "#f3f9f8",
    "foreground": "#1c3a3a",
    "accent": "#b8452c"
  },
  "dark": {
    "background": "#0b2225",
    "foreground": "#d8e6e4",
    "accent": "#f08a70"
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
