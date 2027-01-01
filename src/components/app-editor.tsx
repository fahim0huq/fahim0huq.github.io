import { useState } from "react";
import { BUILD_LIMIT_MB, createApp, makeIcon, newId, putBuild, updateApp } from "@/lib/api";
import type { App } from "@/lib/portal";
import { Modal, Field, Choice, CheckBox, Btn, Submit, useAction } from "./portal-ui";
export function AppEditor({
  app,
  onClose,
  onSaved,
}: {
  app?: App;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const [name, setName] = useState(app?.name || ""),
    [packageName, setPackageName] = useState(app?.package_name || ""),
    [platform, setPlatform] = useState(app?.platform || "android"),
    [description, setDescription] = useState(app?.description || ""),
    [optin, setOptin] = useState(app?.optin_url || ""),
    [install, setInstall] = useState(app?.install_url || ""),
    [version, setVersion] = useState(app?.version || ""),
    [whatsNew, setWhatsNew] = useState(app?.whats_new || ""),
    [days, setDays] = useState(app?.target_days || 14),
    [testers, setTesters] = useState(app?.target_testers || 12),
    [status, setStatus] = useState(app?.status || "active"),
    [standard, setStandard] = useState(true),
    [icon, setIcon] = useState<File | null>(null),
    [apk, setApk] = useState<File | null>(null),
    [progress, setProgress] = useState<number | null>(null);
  const a = useAction();
  return (
    <Modal title={app ? "Edit app" : "Add app"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(
            async () => {
              const id = app?.id ?? newId();
              const iconData = icon ? await makeIcon(icon) : (app?.icon ?? "");
              const build = apk ? await putBuild(id, apk, setProgress) : null;
              const row = {
                name: name.trim(),
                package_name: packageName.trim(),
                platform,
                description: description.trim(),
                icon: iconData,
                optin_url: optin.trim(),
                install_url: install.trim(),
                version: version.trim(),
                whats_new: whatsNew.trim(),
                build_id: build?.id ?? app?.build_id ?? "",
                build_parts: build?.parts ?? app?.build_parts ?? 0,
                build_size: build?.size ?? app?.build_size ?? 0,
                target_days: days,
                target_testers: testers,
                status,
              };
              if (app) await updateApp(id, row);
              else await createApp(id, row, standard);
              onSaved?.(id);
              onClose();
            },
            app ? "App updated." : "App added.",
          );
        }}
      >
        <div className="form-grid">
          <Field label="App name">
            <input
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Package name">
            <input
              maxLength={200}
              value={packageName}
              onChange={(e) => setPackageName(e.target.value)}
              placeholder="com.example.app"
            />
          </Field>
          <Choice
            label="Platform"
            value={platform}
            onChange={setPlatform}
            options={[
              { value: "android", label: "Android" },
              { value: "ios", label: "iOS" },
              { value: "web", label: "Web" },
            ]}
          />
          <Field label="Version">
            <input
              maxLength={100}
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              placeholder="1.0.0"
            />
          </Field>
        </div>
        <Field label="Description">
          <textarea
            maxLength={5000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
          />
        </Field>
        <Field label="Closed test opt-in link">
          <input
            type="url"
            pattern="https?://.*"
            value={optin}
            onChange={(e) => setOptin(e.target.value)}
            placeholder="https://play.google.com/apps/testing/…"
          />
        </Field>
        <Field label="Install or open link">
          <input
            type="url"
            pattern="https?://.*"
            value={install}
            onChange={(e) => setInstall(e.target.value)}
            placeholder="https://play.google.com/store/apps/details?id=…"
          />
        </Field>
        <Field label="What's new">
          <textarea
            rows={3}
            maxLength={5000}
            value={whatsNew}
            onChange={(e) => setWhatsNew(e.target.value)}
          />
        </Field>
        <div className="form-grid">
          <Field label="App icon" hint="PNG, JPEG or WebP, up to 5 MB.">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setIcon(e.target.files?.[0] || null)}
            />
          </Field>
          <Field
            label="APK build (optional)"
            hint={
              app?.build_id
                ? "One is uploaded. Choose another to replace it."
                : `Up to ${BUILD_LIMIT_MB} MB. Only testers of this app can download it.`
            }
          >
            <input
              type="file"
              accept=".apk"
              onChange={(e) => setApk(e.target.files?.[0] || null)}
            />
          </Field>
          <Field label="Target days">
            <input
              required
              type="number"
              min={1}
              max={365}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            />
          </Field>
          <Field label="Target testers">
            <input
              required
              type="number"
              min={1}
              max={1000}
              value={testers}
              onChange={(e) => setTesters(Number(e.target.value))}
            />
          </Field>
        </div>
        {progress !== null && (
          <div className="upload-progress" role="status">
            <progress max={100} value={progress} />
            <span>
              Uploading build · {progress}%{progress === 100 ? " · Finishing…" : ""}
            </span>
          </div>
        )}
        {app ? (
          <Choice
            label="Test status"
            value={status}
            onChange={setStatus}
            options={["active", "paused", "finished"]}
          />
        ) : (
          <CheckBox
            label={`Start with the standard ${days}-day checklist`}
            checked={standard}
            onChange={setStandard}
          />
        )}
        <div className="form-actions">
          <Btn variant="outline" disabled={a.busy} onClick={onClose}>
            Cancel
          </Btn>
          <Submit busy={a.busy} label={app ? "Save changes" : "Add app"} />
        </div>
      </form>
    </Modal>
  );
}
