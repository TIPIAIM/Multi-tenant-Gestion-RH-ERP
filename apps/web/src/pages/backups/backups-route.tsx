import { lazy } from "react";

const BackupsPage = lazy(() => import("./BackupsPage"));

export function BackupsRoute() {
  return <BackupsPage />;
}
