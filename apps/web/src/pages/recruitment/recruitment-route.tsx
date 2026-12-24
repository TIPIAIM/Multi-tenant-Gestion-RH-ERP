import { lazy } from "react";

const RecruitmentPage = lazy(() => import("./RecruitmentPage"));

export function RecruitmentRoute() {
  return <RecruitmentPage />;
}
