import { useLayoutEffect, useRef } from "react";

// Tekstfelt, der vokser med indholdet, så kommentarer ikke skæres af
export default function CommentField({ value, canEdit, label, onChange, onSave }) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const field = ref.current;
    const fit = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [value]);

  return (
    <textarea
      ref={ref}
      className={`comment ${value ? "filled" : ""}`}
      aria-label={label}
      value={value}
      onChange={e => onChange(e.target.value)}
      onBlur={e => onSave(e.target.value)}
      readOnly={!canEdit}
      placeholder={canEdit ? "Add a note…" : "—"}
      rows={1}
    />
  );
}
