// Engelse vertalingen, per gebied een eigen bestand (klein houden per PR).
import { govern } from "./en/govern";
import { deliver } from "./en/deliver";
import { capture } from "./en/capture";
import { settings } from "./en/settings";
import { shell } from "./en/shell";
import { graph } from "./en/graph";
import { connections } from "./en/connections";

export const EN: Record<string, string> = { ...deliver, ...shell, ...settings, ...capture, ...govern, ...graph, ...connections };
