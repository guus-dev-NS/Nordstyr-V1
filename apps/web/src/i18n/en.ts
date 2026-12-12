// Engelse vertalingen, per gebied een eigen bestand (klein houden per PR).
import { govern } from "./en/govern";
import { capture } from "./en/capture";
import { settings } from "./en/settings";
import { shell } from "./en/shell";

export const EN: Record<string, string> = { ...shell, ...settings, ...capture, ...govern };
