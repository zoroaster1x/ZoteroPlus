#!/usr/bin/env python3
"""
ZoteroPlus - OnlyOffice Plugin Installer

Installs the ZoteroPlus plugin to the OnlyOffice Desktop Editors
plugin directory for local development and use.

Usage:
    python3 install.py              # Install plugin
    python3 install.py --uninstall  # Remove plugin
    python3 install.py --link       # Create symlink instead of copy (dev mode)
"""

import os
import sys
import shutil
import argparse
import platform

PLUGIN_DIR_NAME = "{E5A2F1C3-7B8D-4F6A-9C0E-3D2B1A4F5E6D}"
PLUGIN_SOURCE_DIR = os.path.dirname(os.path.abspath(__file__))


def get_plugin_install_paths():
    """Get the OnlyOffice plugin installation directories for the current platform."""
    system = platform.system()
    paths = []

    if system == "Linux":
        home = os.path.expanduser("~")
        # Flatpak path (checked first since Flatpak installs are common)
        flatpak_path = os.path.join(
            home, ".var", "app", "org.onlyoffice.desktopeditors",
            "data", "onlyoffice", "desktopeditors", "sdkjs-plugins"
        )
        paths = [
            flatpak_path,
            os.path.join(home, ".local", "share", "onlyoffice", "desktopeditors", "sdkjs-plugins"),
            "/opt/onlyoffice/desktopeditors/editors/sdkjs-plugins",
            "/var/www/onlyoffice/documentserver/sdkjs-plugins",
        ]
    elif system == "Darwin":  # macOS
        home = os.path.expanduser("~")
        paths = [
            os.path.join(home, "Library", "Application Support", "asc.onlyoffice.ONLYOFFICE", "sdkjs-plugins"),
            "/Applications/ONLYOFFICE.app/Contents/Resources/editors/sdkjs-plugins",
        ]
    elif system == "Windows":
        appdata = os.environ.get("APPDATA", "")
        programfiles = os.environ.get("ProgramFiles", "C:\\Program Files")
        paths = [
            os.path.join(appdata, "ONLYOFFICE", "DesktopEditors", "sdkjs-plugins"),
            os.path.join(programfiles, "ONLYOFFICE", "DesktopEditors", "editors", "sdkjs-plugins"),
        ]

    return paths


def find_install_path():
    """Find the first existing plugin directory.
    
    For Linux Flatpak installs, if the Flatpak data directory exists
    but the sdkjs-plugins subdirectory does not, create it automatically.
    """
    paths = get_plugin_install_paths()

    for path in paths:
        if os.path.isdir(path):
            return path

    # On Linux, check if Flatpak base directory exists and create sdkjs-plugins in it
    if platform.system() == "Linux":
        home = os.path.expanduser("~")
        flatpak_base = os.path.join(
            home, ".var", "app", "org.onlyoffice.desktopeditors",
            "data", "onlyoffice", "desktopeditors"
        )
        if os.path.isdir(flatpak_base):
            flatpak_plugins = os.path.join(flatpak_base, "sdkjs-plugins")
            print(f"Flatpak install detected. Creating plugin directory: {flatpak_plugins}")
            os.makedirs(flatpak_plugins, exist_ok=True)
            return flatpak_plugins

    # If no existing path found, create the user-level one
    if paths:
        user_path = paths[0]
        print(f"Creating plugin directory: {user_path}")
        os.makedirs(user_path, exist_ok=True)
        return user_path

    return None


def get_files_to_copy():
    """Get list of plugin files to install (relative paths)."""
    files = []
    for root, dirs, filenames in os.walk(PLUGIN_SOURCE_DIR):
        # Skip hidden directories and __pycache__
        dirs[:] = [d for d in dirs if not d.startswith('.') and d != '__pycache__']

        for filename in filenames:
            # Skip Python files, hidden files, and development files
            if filename.startswith('.'):
                continue
            if filename == 'install.py':
                continue
            if filename == 'readme.md':
                continue

            filepath = os.path.join(root, filename)
            relpath = os.path.relpath(filepath, PLUGIN_SOURCE_DIR)
            files.append(relpath)

    return files


def install_plugin(install_path, use_symlink=False):
    """Install the plugin to the OnlyOffice plugins directory."""
    dest_dir = os.path.join(install_path, PLUGIN_DIR_NAME)

    # Remove existing installation
    try:
        if os.path.exists(dest_dir) or os.path.islink(dest_dir):
            if os.path.islink(dest_dir):
                os.unlink(dest_dir)
            else:
                shutil.rmtree(dest_dir)
            print(f"Removed existing installation at: {dest_dir}")
    except OSError as e:
        print(f"❌ Failed to remove existing installation: {e}")
        sys.exit(1)

    try:
        if use_symlink:
            # Create symlink for development
            os.symlink(PLUGIN_SOURCE_DIR, dest_dir)
            print(f"Created symlink: {dest_dir} -> {PLUGIN_SOURCE_DIR}")
        else:
            # Copy files
            files = get_files_to_copy()
            for relpath in files:
                src = os.path.join(PLUGIN_SOURCE_DIR, relpath)
                dst = os.path.join(dest_dir, relpath)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(src, dst)

            print(f"Installed {len(files)} files to: {dest_dir}")
    except OSError as e:
        print(f"❌ Installation failed: {e}")
        sys.exit(1)

    print("\n✅ ZoteroPlus plugin installed successfully!")
    print(f"   Location: {dest_dir}")
    print("\n   Restart OnlyOffice Desktop Editors to load the plugin.")
    print("   The plugin will appear in the sidebar as 'ZoteroPlus'.")


def uninstall_plugin(install_path):
    """Remove the plugin from the OnlyOffice plugins directory."""
    dest_dir = os.path.join(install_path, PLUGIN_DIR_NAME)

    try:
        if os.path.exists(dest_dir) or os.path.islink(dest_dir):
            if os.path.islink(dest_dir):
                os.unlink(dest_dir)
            else:
                shutil.rmtree(dest_dir)
            print(f"✅ ZoteroPlus plugin uninstalled from: {dest_dir}")
        else:
            print(f"Plugin not found at: {dest_dir}")
    except OSError as e:
        print(f"❌ Uninstall failed: {e}")
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser(
        description="Install ZoteroPlus plugin for OnlyOffice Desktop Editors"
    )
    parser.add_argument(
        "--uninstall",
        action="store_true",
        help="Remove the plugin"
    )
    parser.add_argument(
        "--link",
        action="store_true",
        help="Create a symlink instead of copying files (development mode)"
    )
    parser.add_argument(
        "--path",
        type=str,
        help="Custom installation path (overrides auto-detection)"
    )

    args = parser.parse_args()

    print("=" * 60)
    print("  ZoteroPlus - OnlyOffice Plugin Installer")
    print("=" * 60)
    print(f"  Platform: {platform.system()} {platform.machine()}")
    print(f"  Source:   {PLUGIN_SOURCE_DIR}")
    print()

    # Find installation path
    if args.path:
        install_path = os.path.abspath(args.path)
        if not os.path.isdir(install_path):
            os.makedirs(install_path, exist_ok=True)
    else:
        install_path = find_install_path()

    if not install_path:
        print("❌ Could not find OnlyOffice plugin directory.")
        print("   Please specify the path with --path option.")
        print()
        print("   Common locations:")
        for p in get_plugin_install_paths():
            print(f"     {p}")
        sys.exit(1)

    print(f"  Install path: {install_path}")
    print()

    if args.uninstall:
        uninstall_plugin(install_path)
    else:
        install_plugin(install_path, use_symlink=args.link)


if __name__ == "__main__":
    main()
