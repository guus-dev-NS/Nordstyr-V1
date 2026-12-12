// Samenstelling van de kennisgraaf: welke bron en welke voorkant. Een andere voorkant = hier een andere lazy-import.
import { lazy } from "react";
import { mockSource } from "./mock";
export type { GraphAnswer, GraphData, GraphNode, GraphEdge, GraphSource, GraphViewProps } from "./contract";
export const graphSource = mockSource;
export const GraphView = lazy(() => import("./sphere/SphereRenderer"));
