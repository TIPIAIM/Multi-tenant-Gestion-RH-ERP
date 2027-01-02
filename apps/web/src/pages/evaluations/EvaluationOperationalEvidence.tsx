import { CheckCircle2, ClipboardCheck, Clock3, FileQuestion, MapPinned, MessageCircle, Target } from "lucide-react";
import type { EvaluationPerformanceSnapshot } from "../../features/evaluations/evaluation.types";
import "./evaluation-operational.css";

type Props = { snapshot: EvaluationPerformanceSnapshot; locked: boolean };
const dateFormat = new Intl.DateTimeFormat("fr-FR", {day:"2-digit",month:"short",year:"numeric",timeZone:"Africa/Conakry"});

export default function EvaluationOperationalEvidence({snapshot,locked}:Props) {
  const data=snapshot.operationalEvidence;
  if (!data || data.version!==1) return <p className="evaluation-evidence-note">{locked
    ? "Cette évaluation conserve son instantané précédent."
    : "Ouvrez ou actualisez cette fiche pour intégrer le suivi des KPI."}</p>;
  const roadmapSubmitted=data.roadmapKpiValidated+data.roadmapKpiPending+data.roadmapKpiDiscussion;
  const required=data.taskKpiRequired+data.roadmapKpiRequired;
  const submitted=data.taskKpiSubmitted+roadmapSubmitted;
  const rate=required?Math.round(Math.min(100,submitted/required*100)):null;
  const missing=Math.max(0,required-submitted);
  const calculationDate=new Date(data.calculatedThrough);
  return <section className="evaluation-evidence-panel" aria-label="Résultats opérationnels et KPI">
    <header className="evaluation-evidence-head">
      <span><Target size={18} aria-hidden="true"/> <strong>Résultats et KPI</strong></span>
      {Number.isFinite(+calculationDate)&&<small>Arrêté au {dateFormat.format(calculationDate)}</small>}
    </header>
    <div className="evaluation-evidence-sources">
      {data.tasksEnabled && <article>
        <span><ClipboardCheck size={17} aria-hidden="true"/> Tâches terminées</span>
        <strong>{snapshot.tasksTotal? snapshot.tasksCompleted+"/"+snapshot.tasksTotal : "—"}</strong>
        <small>{snapshot.tasksTotal? snapshot.taskCompletionRate+" % de réalisation" : "Aucune tâche évaluable"}</small>
      </article>}
      {data.roadmapsEnabled && <article>
        <span><MapPinned size={17} aria-hidden="true"/> Objectifs réalisés</span>
        <strong>{snapshot.roadmapTotalItems? snapshot.roadmapCompletedItems+"/"+snapshot.roadmapTotalItems : "—"}</strong>
        <small>{snapshot.roadmapTotalItems? (snapshot.roadmapProgress??0)+" % de réalisation" : "Aucun objectif évaluable"}</small>
      </article>}
      <article>
        <span><CheckCircle2 size={17} aria-hidden="true"/> KPI documentés</span>
        <strong>{rate===null?"—":rate+" %"}</strong>
        <small>{required? submitted+"/"+required+" preuves requises" : "Aucun KPI requis"}</small>
        {rate!==null&&<progress max={100} value={rate} aria-label="Couverture des KPI requis"/>}
      </article>
    </div>
    {data.tasksEnabled && data.taskKpiRequired>0&&<div className="evaluation-evidence-line"><ClipboardCheck size={16} aria-hidden="true"/> Tâches : <b>{data.taskKpiSubmitted}/{data.taskKpiRequired}</b> preuves soumises</div>}
    {data.roadmapsEnabled && data.roadmapKpiRequired>0&&<div className="evaluation-evidence-states">
      <span><CheckCircle2 size={15} aria-hidden="true"/><b>{data.roadmapKpiValidated}</b> validé(s)</span>
      <span><Clock3 size={15} aria-hidden="true"/><b>{data.roadmapKpiPending}</b> en revue</span>
      <span><MessageCircle size={15} aria-hidden="true"/><b>{data.roadmapKpiDiscussion}</b> à clarifier</span>
    </div>}
    {missing>0&&<div className="evaluation-evidence-line evaluation-evidence-missing"><FileQuestion size={16} aria-hidden="true"/> <b>{missing}</b> KPI requis non renseigné(s)</div>}
    {(!data.tasksEnabled || !data.roadmapsEnabled)&&<p className="evaluation-evidence-note">Source désactivée : {(!data.tasksEnabled&&!data.roadmapsEnabled)?"tâches et feuilles de route":!data.tasksEnabled?"tâches":"feuilles de route"}. Hors calcul.</p>}
    <p className="evaluation-evidence-note">La note des objectifs tient compte de la réalisation et de la présence des preuves. Une preuve soumise ne vaut pas validation qualitative ; l'appréciation finale reste humaine.</p>
  </section>;
}