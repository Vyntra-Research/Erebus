import type {
  ArgosCollaborationLocalBase,
  ArgosCollaborationProfileSettings,
  ArgosCollaborationRemoteBase,
  ArgosCollaborationSettings,
  ArgosCollaborationWorkspaceSettings,
  EnvironmentId,
  ServerArgosCollaborationProfileStatus,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  PlusIcon,
  RefreshCwIcon,
  SaveIcon,
  Share2Icon,
  Trash2Icon,
  Undo2Icon,
  UsersIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "~/hooks/useSettings";
import { usePrimaryEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

function errorMessage(error: unknown): string | null {
  if (typeof error === "string" && error.trim().length > 0) return error;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return null;
}

function parseRemoteIdsInput(value: string): Array<string> {
  const ids = value
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return [...new Set(ids)];
}

interface WorkspaceDraft extends ArgosCollaborationWorkspaceSettings {
  readonly key: string;
}

interface ProfileDraft extends Omit<ArgosCollaborationProfileSettings, "workspaces"> {
  readonly workspaces: ReadonlyArray<WorkspaceDraft>;
}

function makeWorkspaceKey(): string {
  return `workspace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeProfile(
  profile: ArgosCollaborationProfileSettings,
): ArgosCollaborationProfileSettings {
  return {
    id: profile.id.trim(),
    enabled: profile.enabled,
    repositoryUrl: profile.repositoryUrl.trim(),
    memberId: profile.memberId.trim(),
    workspaces: profile.workspaces.map((workspace) => ({
      workspacePath: workspace.workspacePath.trim(),
      folder: workspace.folder.trim(),
      remoteIds: [
        ...new Set(
          workspace.remoteIds
            .map((remoteId) => remoteId.trim())
            .filter((remoteId) => remoteId.length > 0),
        ),
      ],
    })),
  };
}

function toProfileDraft(profile: ArgosCollaborationProfileSettings): ProfileDraft {
  const normalized = normalizeProfile(profile);
  return {
    ...normalized,
    workspaces: normalized.workspaces.map((workspace) => ({
      ...workspace,
      key: makeWorkspaceKey(),
    })),
  };
}

function profileDraftKey(profile: ArgosCollaborationProfileSettings): string {
  return JSON.stringify(normalizeProfile(profile));
}

function generateProfileId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const suffix = Math.random().toString(36).slice(2, 8);
    const id = `repo-${Date.now().toString(36)}-${suffix}`.slice(0, 48);
    if (!existingIds.has(id)) return id;
  }
  return `repo-${Date.now().toString(36)}`.slice(0, 48);
}

function formatSyncTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function baseCounts(nodeCount: number, edgeCount: number): string {
  const nodes = `${nodeCount} ${nodeCount === 1 ? "node" : "nodes"}`;
  const edges = `${edgeCount} ${edgeCount === 1 ? "edge" : "edges"}`;
  return `${nodes} · ${edges}`;
}

function profileStatusLabel(status: ServerArgosCollaborationProfileStatus | undefined): string {
  if (status === undefined) return "Loading";
  switch (status.state) {
    case "disabled":
      return "Disabled";
    case "syncing":
      return "Syncing";
    case "ready":
      return "Ready";
    case "error":
      return "Error";
    case "idle":
      return status.configured ? "Ready" : "Needs setup";
  }
}

function CollaborationField({
  label,
  description,
  value,
  placeholder,
  onChange,
}: {
  readonly label: string;
  readonly description: string;
  readonly value: string;
  readonly placeholder: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5 sm:grid-cols-[minmax(9rem,0.35fr)_minmax(0,1fr)] sm:items-center sm:gap-4">
      <span className="min-w-0">
        <span className="block text-xs font-medium text-foreground">{label}</span>
        <span className="block text-[11px] leading-4 text-muted-foreground/75">{description}</span>
      </span>
      <Input
        nativeInput
        size="compact"
        className="font-mono text-xs"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

function CollaborationRemoteIdsField({
  value,
  onChange,
}: {
  readonly value: ReadonlyArray<string>;
  readonly onChange: (value: Array<string>) => void;
}) {
  const normalizedValue = value.join(", ");
  const [draft, setDraft] = useState(normalizedValue);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setDraft(normalizedValue);
  }, [normalizedValue]);

  return (
    <label className="grid gap-1.5 sm:grid-cols-[minmax(9rem,0.35fr)_minmax(0,1fr)] sm:items-center sm:gap-4">
      <span className="min-w-0">
        <span className="block text-xs font-medium text-foreground">
          Associated remote base IDs
        </span>
        <span className="block text-[11px] leading-4 text-muted-foreground/75">
          Comma-separated IDs such as <code>alice/research</code>. Only these peers join this
          workspace&apos;s Argos collaboration context.
        </span>
      </span>
      <Input
        nativeInput
        size="compact"
        className="font-mono text-xs"
        value={draft}
        placeholder="alice/research, bob/notes"
        aria-label="Associated remote base IDs"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onFocus={() => {
          focusedRef.current = true;
        }}
        onBlur={() => {
          focusedRef.current = false;
          setDraft(parseRemoteIdsInput(draft).join(", "));
        }}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setDraft(next);
          onChange(parseRemoteIdsInput(next));
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setDraft(normalizedValue);
            onChange(parseRemoteIdsInput(normalizedValue));
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function WorkspaceCollaborationCard({
  index,
  workspace,
  localBase,
  remoteBases,
  onChange,
  onRemove,
}: {
  readonly index: number;
  readonly workspace: ArgosCollaborationWorkspaceSettings;
  readonly localBase: ArgosCollaborationLocalBase | undefined;
  readonly remoteBases: ReadonlyArray<ArgosCollaborationRemoteBase>;
  readonly onChange: (next: ArgosCollaborationWorkspaceSettings) => void;
  readonly onRemove: () => void;
}) {
  const selectedRemoteIds = new Set(workspace.remoteIds);

  const toggleRemoteId = (id: string, checked: boolean) => {
    const next = new Set(workspace.remoteIds);
    if (checked) next.add(id);
    else next.delete(id);
    onChange({ ...workspace, remoteIds: [...next] });
  };

  return (
    <div className="rounded-lg border border-border/40 bg-muted/10 p-3">
      <div className="flex items-start justify-between gap-3 pb-3">
        <div className="min-w-0">
          <h4 className="truncate text-sm font-medium text-foreground">
            {localBase?.name ?? `Workspace ${index + 1}`}
          </h4>
          <p className="truncate text-[11px] text-muted-foreground">
            {localBase
              ? `${baseCounts(localBase.nodeCount, localBase.edgeCount)} · published as ${workspace.folder}`
              : "Not published yet. Enter an absolute workspace path and a repository folder, then save and sync."}
          </p>
        </div>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={`Remove workspace ${index + 1}`}
          onClick={onRemove}
        >
          <Trash2Icon className="size-3.5" />
        </Button>
      </div>
      <div className="grid gap-3 border-t border-border/40 pt-3">
        <CollaborationField
          label="Local .argos workspace"
          description="Absolute path to the workspace whose .argos base is shared. Only configured workspaces sync."
          value={workspace.workspacePath}
          placeholder="C:\\path\\to\\workspace or /path/to/workspace"
          onChange={(workspacePath) => onChange({ ...workspace, workspacePath })}
        />
        <CollaborationField
          label="Repository folder"
          description="Folder under members/<memberId>/bases/ in this profile's repository. Lowercase letters, digits, and hyphens."
          value={workspace.folder}
          placeholder="research-shared"
          onChange={(folder) => onChange({ ...workspace, folder })}
        />
        <CollaborationRemoteIdsField
          value={workspace.remoteIds}
          onChange={(remoteIds) => onChange({ ...workspace, remoteIds })}
        />
        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-foreground">Associate synced remote bases</span>
          {remoteBases.length === 0 ? (
            <p className="text-[11px] leading-4 text-muted-foreground/75">
              No peer bases synced for this repository profile yet. You can still enter remote IDs
              above; peers appear here after a sync.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {remoteBases.map((base) => {
                const id = `${base.memberId}/${base.baseKey}`;
                const checked = selectedRemoteIds.has(id);
                return (
                  <label
                    key={id}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border/50 px-2 py-1.5 text-[11px] text-foreground hover:bg-muted/40"
                  >
                    <input
                      type="checkbox"
                      className="size-3.5"
                      checked={checked}
                      onChange={(event) => toggleRemoteId(id, event.currentTarget.checked)}
                    />
                    <span className="font-mono">{id}</span>
                    <span className="text-muted-foreground">· {base.name}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ProfileEditor({
  profile,
  status,
  environmentId,
  onSave,
  onRemove,
}: {
  readonly profile: ArgosCollaborationProfileSettings;
  readonly status: ServerArgosCollaborationProfileStatus | undefined;
  readonly environmentId: EnvironmentId | null;
  readonly onSave: (next: ArgosCollaborationProfileSettings) => void;
  readonly onRemove: () => void;
}) {
  const [draft, setDraft] = useState<ProfileDraft>(() => toProfileDraft(profile));
  const [isSyncing, setIsSyncing] = useState(false);
  const syncCollaboration = useAtomCommand(serverEnvironment.syncArgosCollaboration, {
    reportFailure: false,
  });

  const persisted = normalizeProfile(profile);
  const normalizedDraft = normalizeProfile(draft);
  const dirty = profileDraftKey(normalizedDraft) !== profileDraftKey(persisted);
  const remoteBases = status?.remoteBases ?? [];
  const localBases = status?.localBases ?? [];

  const updateWorkspace = (index: number, next: ArgosCollaborationWorkspaceSettings) => {
    setDraft((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace, workspaceIndex) =>
        workspaceIndex === index ? { ...next, key: workspace.key } : workspace,
      ),
    }));
  };

  const addWorkspace = () => {
    setDraft((current) => ({
      ...current,
      workspaces: [
        ...current.workspaces,
        { workspacePath: "", folder: "", remoteIds: [], key: makeWorkspaceKey() },
      ],
    }));
  };

  const removeWorkspace = (index: number) => {
    setDraft((current) => ({
      ...current,
      workspaces: current.workspaces.filter(
        (_workspace, workspaceIndex) => workspaceIndex !== index,
      ),
    }));
  };

  const handleSave = () => {
    const next = normalizeProfile(draft);
    setDraft({
      ...next,
      workspaces: next.workspaces.map((workspace, index) => ({
        ...workspace,
        key: draft.workspaces[index]?.key ?? makeWorkspaceKey(),
      })),
    });
    if (profileDraftKey(next) !== profileDraftKey(persisted)) onSave(next);
  };

  const handleDiscard = () => {
    setDraft(toProfileDraft(persisted));
  };

  const syncing = isSyncing || (status?.state === "syncing" && !dirty);
  const canSync =
    environmentId !== null &&
    !dirty &&
    profile.enabled &&
    status?.configured === true &&
    status.state !== "syncing" &&
    !isSyncing;

  const handleSync = useCallback(async () => {
    if (!canSync || environmentId === null) return;
    setIsSyncing(true);
    const result = await syncCollaboration({
      environmentId,
      input: { profileId: profile.id },
    });
    setIsSyncing(false);
    if (result._tag === "Success") {
      const value = result.value;
      toastManager.add({
        type: "success",
        title: `Synced ${profile.id}`,
        description: `${value.localBases.length} local ${value.localBases.length === 1 ? "base" : "bases"} · ${value.remoteBases.length} peer ${value.remoteBases.length === 1 ? "base" : "bases"}`,
      });
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: `Could not sync ${profile.id}`,
        description: errorMessage(failure) ?? "The synchronization failed.",
      }),
    );
  }, [canSync, environmentId, profile.id, syncCollaboration]);

  const statusText = (() => {
    if (dirty) {
      return "Unsaved changes. Save this repository profile before it can sync.";
    }
    if (!draft.enabled) {
      return "Disabled. Turn on this repository profile and save to start syncing.";
    }
    if (status === undefined) return "Loading collaboration status…";
    if (status.configurationError) return status.configurationError;
    if (!status.configured) {
      return "Complete the repository URL, member identifier, and workspace entries to start syncing.";
    }
    if (status.state === "syncing") return "Syncing local bases and peer updates…";
    if (status.state === "error" && status.lastError) return status.lastError;
    if (status.lastSyncAt) {
      return `Last synced ${formatSyncTime(status.lastSyncAt)} · ${status.localBases.length} local · ${status.remoteBases.length} peer`;
    }
    if (status.localBases.length === 0 && status.remoteBases.length === 0) {
      return "Ready to sync. Add a workspace to publish local Argos bases.";
    }
    return "Ready to sync.";
  })();

  const title =
    draft.memberId.trim().length > 0 ? `Member ${draft.memberId.trim()}` : "New repository profile";
  const statusIsError = status?.state === "error" || status?.configurationError != null;

  return (
    <div className="mx-3 my-3 rounded-xl border border-border/50 p-3 sm:mx-4">
      <div className="flex flex-col gap-3 border-b border-border/40 pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium text-foreground">{title}</h3>
            {dirty ? (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                Unsaved changes
              </span>
            ) : null}
            <code className="font-mono text-[10px] text-muted-foreground/70">{profile.id}</code>
          </div>
          <p
            className={
              statusIsError && !dirty
                ? "mt-1 max-w-2xl text-xs leading-5 text-destructive"
                : "mt-1 max-w-2xl text-xs leading-5 text-muted-foreground"
            }
          >
            {statusText}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <div className="flex items-center gap-2">
            <Switch
              checked={draft.enabled}
              aria-label={`Enable repository profile ${profile.id}`}
              onCheckedChange={(checked) =>
                setDraft((current) => ({ ...current, enabled: Boolean(checked) }))
              }
            />
            <span className="text-[11px] text-muted-foreground">Enabled</span>
          </div>
          {dirty ? (
            <Button size="xs" variant="ghost-muted" onClick={handleDiscard}>
              <Undo2Icon className="size-3.5" />
              Discard
            </Button>
          ) : null}
          <Button
            size="xs"
            variant={dirty ? "default" : "outline"}
            disabled={!dirty}
            aria-label={`Save repository profile ${profile.id}`}
            onClick={handleSave}
          >
            <SaveIcon className="size-3.5" />
            {dirty ? "Save changes" : "Saved"}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!canSync}
            aria-label={`Sync repository profile ${profile.id}`}
            onClick={() => void handleSync()}
          >
            <RefreshCwIcon className={syncing ? "size-3.5 animate-spin" : "size-3.5"} />
            {syncing ? "Syncing…" : "Sync now"}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`Remove repository profile ${profile.id}`}
            onClick={onRemove}
          >
            <Trash2Icon className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="grid gap-3 border-b border-border/40 py-3">
        <CollaborationField
          label="Repository"
          description="HTTPS, SSH, or file Git URL for this profile. Configure Git authentication on this machine."
          value={draft.repositoryUrl}
          placeholder="git@github.com:org/argos-memory.git"
          onChange={(repositoryUrl) => setDraft((current) => ({ ...current, repositoryUrl }))}
        />
        <CollaborationField
          label="Member ID"
          description="Unique per member or machine in this repository. Only members/<memberId>/ is written by this member."
          value={draft.memberId}
          placeholder="alice"
          onChange={(memberId) => setDraft((current) => ({ ...current, memberId }))}
        />
      </div>

      <div className="pt-3">
        <div className="flex flex-col gap-2 pb-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Shared workspaces
            </h4>
            <p className="max-w-2xl text-[11px] leading-4 text-muted-foreground/75">
              Only workspaces configured in this profile publish their local <code>.argos</code>{" "}
              base to this repository. Each workspace lists the peer base IDs whose read-only
              results join its Argos context.
            </p>
          </div>
          <Button size="xs" variant="outline" onClick={addWorkspace}>
            <PlusIcon className="size-3.5" />
            Add workspace
          </Button>
        </div>
        {draft.workspaces.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 px-4 py-5 text-center text-xs text-muted-foreground">
            No workspaces configured in this repository profile. Add a workspace to publish its
            local .argos base and associate remote bases with its Argos context.
          </div>
        ) : (
          <div className="grid gap-3">
            {draft.workspaces.map((workspace, index) => (
              <WorkspaceCollaborationCard
                key={workspace.key}
                index={index}
                workspace={workspace}
                localBase={localBases.find((base) => base.baseKey === workspace.folder.trim())}
                remoteBases={remoteBases}
                onChange={(next) => updateWorkspace(index, next)}
                onRemove={() => removeWorkspace(index)}
              />
            ))}
          </div>
        )}
        <p className="pt-2 text-[11px] leading-4 text-muted-foreground/75">
          Changes in this profile stay local until you click <strong>Save changes</strong>. Saving
          an enabled, valid profile starts syncing it.
        </p>
      </div>
    </div>
  );
}

function SharedBaseList({
  bases,
  emptyText,
  peer = false,
}: {
  readonly bases: ReadonlyArray<ArgosCollaborationLocalBase | ArgosCollaborationRemoteBase>;
  readonly emptyText: string;
  readonly peer?: boolean;
}) {
  if (bases.length === 0) {
    return <p className="mt-2 text-xs text-muted-foreground/80">{emptyText}</p>;
  }
  return (
    <ul className="mt-2 space-y-2">
      {bases.map((base) => {
        const key = peer
          ? `${(base as ArgosCollaborationRemoteBase).memberId}/${base.baseKey}`
          : base.baseKey;
        return (
          <li key={key} className="min-w-0">
            <p className="truncate text-xs font-medium text-foreground">{base.name}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {peer ? (
                <>
                  {(base as ArgosCollaborationRemoteBase).memberId}/<code>{base.baseKey}</code>
                </>
              ) : (
                <code>{base.baseKey}</code>
              )}{" "}
              · {baseCounts(base.nodeCount, base.edgeCount)}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function CollaborationSettings() {
  const environmentId = usePrimaryEnvironment()?.environmentId ?? null;
  const collaboration = usePrimarySettings((settings) => settings.argosCollaboration);
  const updateSettings = useUpdatePrimarySettings();
  const patchCollaboration = useCallback(
    (profiles: ArgosCollaborationSettings["profiles"]) => {
      updateSettings({ argosCollaboration: { profiles } });
    },
    [updateSettings],
  );

  const {
    data: status,
    error: statusError,
    isPending,
    refresh,
  } = useEnvironmentQuery(
    environmentId === null
      ? null
      : serverEnvironment.argosCollaborationStatus({ environmentId, input: {} }),
  );

  const anyEnabled = collaboration.profiles.some((profile) => profile.enabled);
  useEffect(() => {
    if (environmentId === null || !anyEnabled) return;
    const interval = setInterval(refresh, 4_000);
    return () => clearInterval(interval);
  }, [anyEnabled, environmentId, refresh]);

  const statusesById = new Map<string, ServerArgosCollaborationProfileStatus>(
    (status?.profiles ?? []).map((profileStatus) => [profileStatus.id, profileStatus]),
  );

  const handleAddProfile = useCallback(() => {
    const existingIds = new Set(collaboration.profiles.map((profile) => profile.id));
    patchCollaboration([
      ...collaboration.profiles,
      {
        id: generateProfileId(existingIds),
        enabled: false,
        repositoryUrl: "",
        memberId: "",
        workspaces: [],
      },
    ]);
  }, [collaboration.profiles, patchCollaboration]);

  const handleSaveProfile = useCallback(
    (next: ArgosCollaborationProfileSettings) => {
      patchCollaboration(
        collaboration.profiles.map((profile) => (profile.id === next.id ? next : profile)),
      );
      toastManager.add({
        type: "success",
        title: "Repository profile saved",
        description: next.enabled
          ? "Erebus will sync this profile and its configured workspaces."
          : "This repository profile is saved with syncing disabled.",
      });
    },
    [collaboration.profiles, patchCollaboration],
  );

  const handleRemoveProfile = useCallback(
    (profileId: string) => {
      patchCollaboration(collaboration.profiles.filter((profile) => profile.id !== profileId));
    },
    [collaboration.profiles, patchCollaboration],
  );

  const summaryText = (() => {
    if (collaboration.profiles.length === 0) {
      return "Add a repository profile, configure its repository and member, then save to start syncing.";
    }
    if (statusError) return errorMessage(statusError) ?? "Could not load collaboration status.";
    if (!status) return "Loading collaboration status…";
    const enabledProfiles = collaboration.profiles.filter((profile) => profile.enabled);
    if (enabledProfiles.length === 0) {
      return "All repository profiles are disabled. Turn one on and save to start syncing.";
    }
    const statuses = enabledProfiles
      .map((profile) => statusesById.get(profile.id))
      .filter((entry): entry is ServerArgosCollaborationProfileStatus => entry !== undefined);
    const errored = statuses.filter((entry) => entry.state === "error").length;
    if (errored > 0) {
      return `${errored} repository ${errored === 1 ? "profile needs" : "profiles need"} attention.`;
    }
    const syncingCount = statuses.filter((entry) => entry.state === "syncing").length;
    if (syncingCount > 0) {
      return `Syncing ${syncingCount} of ${enabledProfiles.length} enabled repository ${enabledProfiles.length === 1 ? "profile" : "profiles"}…`;
    }
    const ready = statuses.filter((entry) => entry.state === "ready").length;
    if (ready === enabledProfiles.length) {
      return `${ready} enabled repository ${ready === 1 ? "profile is" : "profiles are"} ready.`;
    }
    return "Repository profile status is updating.";
  })();
  const summaryIsError =
    statusError != null || (status?.profiles.some((profile) => profile.state === "error") ?? false);

  return (
    <SettingsPageContainer>
      <SettingsSection
        title="Argos collaboration"
        icon={<Share2Icon className="size-4" />}
        headerAction={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="Refresh Argos collaboration status"
            disabled={environmentId === null || isPending}
            onClick={refresh}
          >
            <RefreshCwIcon className={isPending ? "size-3.5 animate-spin" : "size-3.5"} />
          </Button>
        }
      >
        <SettingsRow
          {...searchableSetting("argos-collaboration")}
          description="Manage one or more Git repository profiles. Each profile has its own repository, member identity, and configured workspaces; changes stay local until you save the profile."
          status={
            <span className={summaryIsError ? "text-destructive" : undefined}>{summaryText}</span>
          }
          control={
            <Button size="xs" variant="outline" onClick={handleAddProfile}>
              <PlusIcon className="size-3.5" />
              Add repository profile
            </Button>
          }
        />
        {collaboration.profiles.length === 0 ? (
          <div className="mx-3 my-2 rounded-xl border border-dashed border-border/60 px-4 py-5 text-center text-xs text-muted-foreground sm:mx-4">
            No repository profiles configured. Add a repository profile to share configured
            workspace .argos bases through Git.
          </div>
        ) : (
          collaboration.profiles.map((profile) => (
            <ProfileEditor
              key={profile.id}
              profile={profile}
              status={statusesById.get(profile.id)}
              environmentId={environmentId}
              onSave={handleSaveProfile}
              onRemove={() => handleRemoveProfile(profile.id)}
            />
          ))
        )}
      </SettingsSection>

      <SettingsSection
        {...searchableSetting("argos-collaboration-workspaces")}
        icon={<UsersIcon className="size-4" />}
        headerAction={
          <span className="text-[11px] text-muted-foreground">Refreshes every few seconds</span>
        }
      >
        {collaboration.profiles.length === 0 ? (
          <div className="mx-3 my-2 rounded-xl border border-dashed border-border/60 px-4 py-5 text-center text-xs text-muted-foreground sm:mx-4">
            Shared bases appear here after you add and save a repository profile.
          </div>
        ) : (
          collaboration.profiles.map((profile) => {
            const profileStatus = statusesById.get(profile.id);
            const localBases = profileStatus?.localBases ?? [];
            const remoteBases = profileStatus?.remoteBases ?? [];
            const stateLabel = profileStatusLabel(profileStatus);
            const localEmptyText = !profile.enabled
              ? "Profile is disabled; local Argos bases stay on this machine."
              : profileStatus?.configured === false
                ? "Complete and save this profile to sync bases."
                : "No configured workspaces are published yet.";
            const peerEmptyText = !profile.enabled
              ? "Enable and save this profile to pull read-only peer bases."
              : profileStatus?.configured === false
                ? "Complete and save this profile to pull peer bases."
                : "No peer bases synced for this repository profile yet.";
            return (
              <div
                key={profile.id}
                className="mx-3 my-2 rounded-xl border border-border/50 p-3 sm:mx-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-medium text-foreground">
                      {profile.memberId.trim().length > 0
                        ? `Member ${profile.memberId.trim()}`
                        : "Unconfigured profile"}{" "}
                      <span className="font-mono text-[11px] font-normal text-muted-foreground">
                        · {profile.id}
                      </span>
                    </h3>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {profile.repositoryUrl.trim().length > 0
                        ? profile.repositoryUrl
                        : "No repository URL configured"}
                    </p>
                  </div>
                  <span
                    className={
                      profileStatus?.state === "error"
                        ? "shrink-0 rounded-full border border-destructive/40 px-2 py-0.5 text-[10px] text-destructive"
                        : "shrink-0 rounded-full border border-border/60 px-2 py-0.5 text-[10px] text-muted-foreground"
                    }
                  >
                    {stateLabel}
                  </span>
                </div>
                <div className="grid gap-3 border-t border-border/40 pt-3 sm:grid-cols-2 sm:gap-4">
                  <div className="rounded-lg border border-border/40 p-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Local
                    </h4>
                    <SharedBaseList bases={localBases} emptyText={localEmptyText} />
                  </div>
                  <div className="rounded-lg border border-border/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Peer bases
                      </h4>
                      <span className="rounded-full border border-border/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        Read-only
                      </span>
                    </div>
                    <SharedBaseList bases={remoteBases} emptyText={peerEmptyText} peer />
                  </div>
                </div>
              </div>
            );
          })
        )}
        <p className="px-3 pb-3 text-[11px] leading-4 text-muted-foreground/75 sm:px-4">
          Argos read tools add associated peer results from the workspace&apos;s repository profile
          under a separate read-only <code>collaboration</code> section with{" "}
          <code>collab:&lt;memberId&gt;:&lt;baseKey&gt;:&lt;nodeId&gt;</code> identifiers. Write
          tools only change local bases.
        </p>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
