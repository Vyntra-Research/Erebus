/**
 * The Argos plugin is installed and updated by Erebus under this exact id.
 * Provider configuration that references the plugin must use the same id.
 */
export const MANAGED_ARGOS_PLUGIN_ID = "argos@argos-marketplace";

/** The MCP server name declared by the managed Argos plugin. */
export const MANAGED_ARGOS_MCP_SERVER_NAME = "argos";

/**
 * The read-only subset a read-only explorer may call. The Argos MCP server
 * registers its tools with their own `argos_` prefix, so the provider-facing
 * names below are already complete.
 */
export const MANAGED_ARGOS_READ_TOOLS = [
  "argos_status",
  "argos_search",
  "argos_get_node",
  "argos_list_nodes",
  "argos_inspect_node",
  "argos_map",
  "argos_find_chains",
] as const;
