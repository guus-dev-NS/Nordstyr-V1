// Engelse vertalingen, per gebied een eigen bestand (klein houden per PR).
import { capture } from "./en/capture";
import { settings } from "./en/settings";
import { shell } from "./en/shell";

export const EN: Record<string, string> = { ...shell, ...settings, ...capture };
