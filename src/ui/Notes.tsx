/** Notes: the side panel's section for the selected place, and the 📌 panel listing them all. */
import { useMemo, useState } from "react";
import { nodeId } from "../lib/hash";
import { notesAt, orphans } from "../lib/notes";
import type { Note } from "../lib/types";
import { useApp } from "../store";
import { relTime } from "./hooks";

function NoteCard({ note, showPath }: { note: Note; showPath?: boolean }) {
  const update = useApp((s) => s.updateNote);
  const remove = useApp((s) => s.deleteNote);
  const flyTo = useApp((s) => s.flyTo);
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <li className="note-card" data-testid="note">
      {showPath && (
        <div className="where">
          <button className="link mono" onClick={() => void flyTo({ world: "main", id: nodeId(note.path) })} title="Fly there">
            {note.path || "(the whole island)"}
          </button>
        </div>
      )}
      {editing === null ? (
        <p>{note.text}</p>
      ) : (
        <textarea
          autoFocus
          value={editing}
          aria-label="Edit note"
          onChange={(e) => setEditing(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              void update(note.id, editing);
              setEditing(null);
            } else if (e.key === "Escape") {
              e.stopPropagation();
              setEditing(null);
            }
          }}
        />
      )}
      <div className="meta">
        <span>
          {note.author ?? "Someone"} · {relTime(note.updated ?? note.created)}
          {note.updated ? " (edited)" : ""}
        </span>
        <span className="spacer" />
        {editing === null ? (
          <>
            <button className="link" onClick={() => setEditing(note.text)}>
              Edit
            </button>
            <button className="link" onClick={() => void remove(note.id)} data-testid="note-delete">
              Delete
            </button>
          </>
        ) : (
          <>
            <button
              className="link"
              onClick={() => {
                void update(note.id, editing);
                setEditing(null);
              }}
            >
              Save
            </button>
            <button className="link" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </>
        )}
      </div>
    </li>
  );
}

/** "Add a note" box (Ctrl/Cmd+Enter saves). */
function NoteForm({ path }: { path: string }) {
  const add = useApp((s) => s.addNote);
  const [text, setText] = useState("");
  const save = () => {
    if (!text.trim()) return;
    void add(path, text);
    setText("");
  };
  return (
    <div className="note-form">
      <textarea
        value={text}
        placeholder="Write a note for this place… (Ctrl+Enter to save)"
        aria-label="New note"
        data-testid="note-input"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
        }}
      />
      <div className="row">
        <button className="btn primary" onClick={save} disabled={!text.trim()} data-testid="note-add">
          📌 Pin note
        </button>
      </div>
    </div>
  );
}

/** Notes on the selected file or folder (side panel). */
export function NotesSection({ path, isDir }: { path: string; isDir: boolean }) {
  const notes = useApp((s) => s.notes);
  const setPanel = useApp((s) => s.setPanel);
  const { here, inside } = useMemo(() => notesAt(notes, path, isDir), [notes, path, isDir]);
  return (
    <section className="notes" data-testid="notes-section">
      <h3>
        📝 Notes {here.length > 0 && <small>({here.length})</small>}
      </h3>
      {here.length > 0 && (
        <ul className="note-list">
          {here.map((n) => (
            <NoteCard key={n.id} note={n} />
          ))}
        </ul>
      )}
      {inside.length > 0 && (
        <p className="muted small">
          <button className="link" onClick={() => setPanel("notes")}>
            +{inside.length} note{inside.length === 1 ? "" : "s"} on things inside
          </button>
        </p>
      )}
      <NoteForm path={path} />
    </section>
  );
}

/** Every note in the repo, searchable, plus where they're kept. */
export function NotesPanel() {
  const notes = useApp((s) => s.notes);
  const shared = useApp((s) => s.notesShared);
  const setShared = useApp((s) => s.setNotesShared);
  const setPanel = useApp((s) => s.setPanel);
  const live = useApp((s) => s.live);
  const [q, setQ] = useState("");
  const paths = useMemo(() => new Set(Object.values(live?.nodes ?? {}).map((n) => n.path)), [live]);
  const lost = useMemo(() => orphans(notes, (p) => paths.has(p)), [notes, paths]);
  const query = q.trim().toLowerCase();
  const shown = notes
    .filter((n) => !lost.includes(n))
    .filter((n) => !query || n.text.toLowerCase().includes(query) || n.path.toLowerCase().includes(query) || (n.author ?? "").toLowerCase().includes(query))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.created < b.created ? -1 : 1));
  return (
    <aside className="panel left" aria-label="Notes" data-testid="notes-panel">
      <div className="panel-head">
        <h2>📌 Notes</h2>
        <button className="close" onClick={() => setPanel("none")} aria-label="Close">
          ×
        </button>
      </div>
      <label className="share-toggle">
        <input type="checkbox" checked={shared} onChange={(e) => void setShared(e.target.checked)} data-testid="notes-shared" />
        <span>
          Share with the team
          <small>
            {shared ? (
              <>
                Saved in <code>.gitlands/notes.json</code> in the repo: commit it so others see these notes.
              </>
            ) : (
              <>Saved only on this computer. Turn on to keep them in the repo, ready to commit.</>
            )}
          </small>
        </span>
      </label>
      {notes.length === 0 ? (
        <p className="muted">No notes yet. Select a file or folder and pin a note to it from the side panel.</p>
      ) : (
        <>
          <input className="notes-search" placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
          <ul className="note-list">
            {shown.map((n) => (
              <NoteCard key={n.id} note={n} showPath />
            ))}
          </ul>
          {shown.length === 0 && <p className="muted">No notes match “{q}”.</p>}
          {lost.length > 0 && (
            <section>
              <h3>🧭 Lost notes</h3>
              <p className="muted small">These places aren't in the repo any more (deleted or renamed).</p>
              <ul className="note-list">
                {lost.map((n) => (
                  <NoteCard key={n.id} note={n} showPath />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </aside>
  );
}
