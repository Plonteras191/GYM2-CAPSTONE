import { createPortal } from 'react-dom';

/**
 * Content that only appears on paper.
 *
 * The app sits in a box one screen tall that scrolls, so a report printed from
 * inside it was cut to one screen, or came out blank when the page was
 * scrolled down. This puts the report straight under <body>, outside the app.
 * While it is on the page, printing hides the app and prints only this, on as
 * many sheets as it needs (see .print-only in index.css).
 */
export default function PrintPortal({ children }) {
  return createPortal(<div className="print-only">{children}</div>, document.body);
}
