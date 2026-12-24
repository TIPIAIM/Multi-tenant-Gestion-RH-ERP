import { lazy } from "react";

const TrainingsPage = lazy(() => import("./TrainingsPage"));

export function TrainingRoute() {
  return <TrainingsPage />;
}
