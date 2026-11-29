# Project settings

Projects organize threads independently of the local filesystem. A project may have no local folder, and its name and thread membership still sync between Erebus installations.

## Local workspace

Use **Local workspace** to link, change, or unlink the folder used by Git, terminal, diff, pull request, and project-script actions. The same controls are available from the project's `...` menu in the sidebar. Unlinking a folder does not delete it or remove the project and its threads from Erebus.

When no folder is linked, agents use an Erebus-managed workspace for ordinary provider and research work. Link a local folder before using filesystem or source-control actions that target a real checkout.

## Customize a project icon

Erebus selects a project icon automatically. It checks `t3.json`, common favicon and app icon
paths, and icon links in project HTML files.

To choose a different icon:

1. Open **Settings** and select **Projects**.
2. Select the project.
3. Under **Appearance**, select **Choose a project file**.
4. Search for an image file and select it.

Erebus supports SVG, PNG, ICO, JPEG, GIF, AVIF, and WebP files. The selected path applies to
each checkout in the project group and appears in the local app.

Choosing a project file requires a linked local folder. Unlinked projects use the folder icon.

To use automatic detection again, select **Automatic**.
