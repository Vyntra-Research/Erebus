import { createFileRoute } from "@tanstack/react-router";

import { CollaborationSettings } from "../components/settings/CollaborationSettings";

function SettingsCollaborationRoute() {
  return <CollaborationSettings />;
}

export const Route = createFileRoute("/settings/collaboration")({
  component: SettingsCollaborationRoute,
});
