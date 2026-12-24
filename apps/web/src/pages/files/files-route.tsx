import { lazy } from "react";

const FilesPage = lazy(() => import("./FilesPage"));

export function FilesRoute() {
  return <FilesPage />;
}
