import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { ArrowUpRight, Check, Plus, X } from "lucide-react";
import { copy } from "@/lib/api";
import { friendly } from "@/lib/backend";
import { safeUrl, sources, titleCase, type App } from "@/lib/portal";

type Variant = "default" | "outline" | "ghost" | "link" | "destructive";

export function Btn({
  variant = "default",
  className = "",
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: Variant }) {
  return <button type={type} className={`btn btn-${variant} ${className}`} {...props} />;
}

/** Runs a write and reports the result in a toast. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  return {
    busy,
    run: async (work: () => Promise<unknown>, message: string | null = "Saved.") => {
      if (running.current) return false;
      running.current = true;
      setBusy(true);
      try {
        await work();
        if (message) toast.success(message);
        return true;
      } catch (e) {
        toast.error(friendly(e).message);
        return false;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
  };
}

export function Copy({
  text,
  label = "Copy",
  variant = "outline",
}: {
  text: string;
  label?: string;
  variant?: Variant;
}) {
  const [done, setDone] = useState(false);
  return (
    <Btn
      variant={variant}
      onClick={async () => {
        try {
          await copy(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 1800);
        } catch {
          toast.error("Couldn't copy. Select the text and copy it by hand.");
        }
      }}
    >
      {done ? (
        <>
          <Check size={15} /> Copied
        </>
      ) : (
        label
      )}
    </Btn>
  );
}

export function Modal({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog"
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="dialog-head">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="Close">
              <X size={18} />
            </Dialog.Close>
          </div>
          {description && <Dialog.Description>{description}</Dialog.Description>}
          <div className="dialog-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Choice({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  options: readonly (string | { value: string; label: string })[];
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => {
          const item = typeof o === "string" ? { value: o, label: titleCase(o) } : o;
          return (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          );
        })}
      </select>
    </Field>
  );
}

export function CheckBox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (b: boolean) => void;
}) {
  return (
    <label className="check-label">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

export function Empty({
  title,
  description,
  action,
  onAction,
}: {
  title: string;
  description: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{description}</p>
      {action && (
        <Btn onClick={onAction}>
          <Plus size={16} />
          {action}
        </Btn>
      )}
    </div>
  );
}

export function Picture({ app, id, alt }: { app: string; id: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (!id) return null;
  if (broken) return <p className="secondary">Image unavailable</p>;
  return (
    <img
      src={`/api/image/${app}/${id}`}
      alt={alt}
      className="proof-image"
      loading="lazy"
      onError={() => setBroken(true)}
    />
  );
}

export function AppIcon({ app }: { app: App }) {
  return (
    <span className="app-icon" aria-hidden="true">
      {app.icon.startsWith("data:image/") ? (
        <img src={app.icon} alt="" className="icon-image" />
      ) : (
        app.name.trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}

export function Confirm({
  title,
  description,
  onConfirm,
  onClose,
  typed,
  label = "Remove",
  success = "Removed.",
  danger = true,
}: {
  title: string;
  description: string;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
  typed?: string;
  label?: string;
  success?: string;
  danger?: boolean;
}) {
  const [value, setValue] = useState("");
  const a = useAction();
  return (
    <Modal title={title} description={description} onClose={onClose}>
      {typed && (
        <Field label={`Type ${typed} to confirm`}>
          <input value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
        </Field>
      )}
      <div className="form-actions">
        <Btn variant="outline" onClick={onClose}>
          Cancel
        </Btn>
        <Btn
          variant={danger ? "destructive" : "default"}
          disabled={a.busy || (!!typed && value.trim() !== typed.trim())}
          onClick={async () => {
            if (await a.run(onConfirm, success)) onClose();
          }}
        >
          {a.busy ? "Please wait…" : label}
        </Btn>
      </div>
    </Modal>
  );
}

export function Submit({ busy, label = "Save changes" }: { busy: boolean; label?: string }) {
  return (
    <Btn type="submit" disabled={busy}>
      {busy ? "Saving…" : label}
    </Btn>
  );
}

export function External({ url, children }: { url: string; children: ReactNode }) {
  const href = safeUrl(url);
  return href ? (
    <a className="external" href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <ArrowUpRight size={15} />
    </a>
  ) : null;
}

export function StatusSource({
  status,
  source,
  mine = false,
}: {
  status: string;
  source: string | null;
  mine?: boolean;
}) {
  const label = status === "done" ? "Done" : status === "blocked" ? "Blocked" : "To do";
  const how =
    status === "todo"
      ? source === "admin"
        ? mine
          ? "Sent back by the developer"
          : "Sent back"
        : ""
      : mine && source === "tester"
        ? "Marked by you"
        : source
          ? (sources[source] ?? "")
          : "";
  return (
    <span className={`task-status ${status}`}>
      <span>
        {status === "done" && <Check size={14} strokeWidth={2.5} />}
        {label}
      </span>
      {how && <small>{how}</small>}
    </span>
  );
}
