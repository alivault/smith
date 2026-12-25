import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react"
import styles from "./github.module.css"

/** What people wrote on GitHub. Pictures are links, so nothing is loaded. */
export function Prose({ text }: { text: string }) {
  return (
    <div className={styles.prose} data-transcript-markdown="">
      <Markdown
        text={text.replace(/<!--[\s\S]*?-->/g, "")}
        components={imageLinks}
        breaks
      />
    </div>
  )
}
