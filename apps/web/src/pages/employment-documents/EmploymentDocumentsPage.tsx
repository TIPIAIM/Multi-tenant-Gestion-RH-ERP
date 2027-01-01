import { useSearchParams } from "react-router-dom";
import { useState } from "react";
import { isAxiosError } from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Eye, FileCheck2, Search, Send } from "lucide-react";
import { Link, useMatch } from "react-router-dom";
import { getAgentReferences } from "../../features/agents/agent.api";
import { useAuth } from "../../features/auth/auth.context";
import { useSaasAccount } from "../../features/saas/saas-api";
import { isModuleAllowedForPath } from "../../features/saas/module-access";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { api } from "../../lib/api";
import { downloadFile } from "../../lib/download-file";
import { useObjectUrl } from "../../lib/use-object-url";
import DownloadControl from "../../components/DownloadControl";
import "./employment-documents.css";

type Issued = {
  _id: string; kind: string; title: string; agentName: string; issuedAt: string;
  communicationId?: string; shareState?: string;
};
const formatDate = (value: string) => new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium", timeZone: "UTC",
}).format(new Date(value));

function EmploymentDocuments({ certificate }: { certificate: boolean }) {
  const { user } = useAuth();
  const account = useSaasAccount();
  const communicationsAllowed = isModuleAllowedForPath("/piece-transfers", account.data?.modules);
  const [notificationParams, setNotificationParams] = useSearchParams();
  const requestedDocument = notificationParams.get("document");
  const documentId = requestedDocument && /^[a-f\d]{24}$/i.test(requestedDocument) ? requestedDocument : undefined;
  const canIssue = user?.role === "RH_MANAGER" || user?.role === "TENANT_ADMIN";
  const heading = certificate ? "Certificats" : "Attestations";
  const prefix = certificate ? "certificat" : "attestation";
  const [kind, setKind] = useState("travail");
  const [search, setSearch] = useState("");
  const [agentId, setAgentId] = useState("");
  const [director, setDirector] = useState("");
  const [notes, setNotes] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const listKey = ["employment-documents", user?.tenantId, user?.id, prefix, documentId, documentId ? 1 : page];
  const list = useQuery({
    queryKey: listKey,
    queryFn: async ({ signal }) => (await api.get<{ data: { items: Issued[]; pages: number } }>("/employment-documents", {
      params: { category: prefix, page: documentId ? 1 : page, document: documentId }, signal,
    })).data.data,
  });
  const agents = useQuery({
    queryKey: ["employment-document-agents", user?.tenantId, user?.id, prefix, search],
    queryFn: () => getAgentReferences(certificate ? "certificats" : "attestations", { search: search.trim() || undefined, page: 1, limit: 40 }),
    enabled: canIssue,
  });
  const selected = agents.data?.items.find(agent => agent.id === agentId);
  const values = { agentId, kind: `${prefix}-${kind}`, director, notes };
  const preview = useMutation({
    mutationFn: async () => {
      const result = await api.post<Blob>("/employment-documents/preview", values, { responseType: "blob" }).catch(async (error: unknown) => {
        const body = isAxiosError<Blob>(error) ? error.response?.data : undefined;
        if (body instanceof Blob) {
          const payload = await body.text().then(text => JSON.parse(text)).catch(() => null);
          if (typeof payload?.error?.message === "string") throw new Error(payload.error.message, { cause: error });
        }
        throw error;
      });
      const revision = result.headers["x-document-revision"];
      if (typeof revision !== "string" || !/^[a-f\d]{64}$/.test(revision)) throw new Error("La version de l’aperçu est indisponible.");
      return { blob: result.data, revision };
    },
  });
  const previewUrl = useObjectUrl(preview.data?.blob);
  const publish = useMutation({
    mutationFn: () => api.post("/employment-documents", { ...values, previewRevision: preview.data?.revision, accepted }, { timeout: 120_000 }),
    onSuccess: () => {
      preview.reset();
      setAccepted(false);
      setPage(1);
      void client.invalidateQueries({ queryKey: ["employment-documents"] });
    },
  });
  const share = useMutation({
    mutationFn: (id: string) => api.post(`/employment-documents/${id}/share`),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["employment-documents"] }),
  });
  const busy = preview.isPending || publish.isPending;
  function change() {
    preview.reset();
    publish.reset();
    setAccepted(false);
  }
  const failure = publish.error ?? list.error ?? agents.error;
  return (
    <section className="employment-documents">
      <header><FileCheck2 size={20} aria-hidden="true" /><h1>{heading}</h1></header>
      {canIssue && (
        <form onSubmit={event => { event.preventDefault(); setAccepted(false); preview.mutate(); }}>
          <fieldset disabled={busy}>
            <legend>Préparer un document</legend>
            <div className="employment-document-fields">
              <label>Type<select value={kind} onChange={e => { change(); setKind(e.target.value); }}>
                <option value="travail">{certificate ? "Certificat" : "Attestation"} de travail</option>
                <option value="stage">{certificate ? "Certificat" : "Attestation"} de stage</option>
              </select></label>
              <label><span><Search size={12} aria-hidden="true" /> Rechercher un agent</span><input value={search}
                onChange={e => { change(); setAgentId(""); setSearch(e.target.value); }} placeholder="Nom ou matricule" /></label>
              <label>Agent<select required value={agentId} onChange={e => { change(); setAgentId(e.target.value); }}>
                <option value="">{agents.isFetching ? "Recherche…" : "Sélectionner un agent"}</option>
                {agents.data?.items.map(agent => <option key={agent.id} value={agent.id}>{agent.fullName} · {agent.matricule}</option>)}
              </select></label>
              <label>Directeur général<input required minLength={2} maxLength={120} value={director}
                onChange={e => { change(); setDirector(e.target.value); }} autoComplete="off" /></label>
              <label className="employment-notes">Mention complémentaire <textarea rows={2} maxLength={350} value={notes}
                onChange={e => { change(); setNotes(e.target.value); }} /></label>
            </div>
            {selected && <p>Début {formatDate(selected.employmentStartDate)}{selected.employmentEndDate && <> · Fin {formatDate(selected.employmentEndDate)}</>}</p>}
            <button type="submit" disabled={!agentId || director.trim().length < 2}>
              <Eye size={12} aria-hidden="true" /> {preview.isPending ? "Préparation…" : "Aperçu"}
            </button>
          </fieldset>
          {preview.isError && <p role="alert">{getApiErrorMessage(preview.error)}</p>}
          {previewUrl && <div className="employment-preview">
            <iframe src={previewUrl} title="Aperçu PDF avec la signature du directeur général" />
            <a href={previewUrl} target="_blank" rel="noreferrer">Ouvrir l’aperçu</a>
            <label><input type="checkbox" disabled={busy} checked={accepted} onChange={e => setAccepted(e.target.checked)} /> Je valide le document et la signature affichés.</label>
            <button type="button" disabled={!accepted || busy} onClick={() => publish.mutate()}>
              <Check size={12} aria-hidden="true" /> {publish.isPending ? "Validation…" : "Valider et remettre à l’agent"}
            </button>
          </div>}
          {publish.isSuccess && <p role="status">Document validé et disponible pour l’agent.</p>}
        </form>
      )}
      {failure && <p role="alert">{getApiErrorMessage(failure)}</p>}
      <section className="employment-register" aria-label="Documents validés">
        <h2>{documentId ? "Document concerné" : "Documents validés"}</h2>
        {documentId && <button type="button" onClick={() => { setNotificationParams({}); setPage(1); }}>Afficher tous les documents</button>}
        {list.isLoading && <p role="status">Chargement…</p>}
        {list.isSuccess && list.data.items.length === 0 && <p>{documentId ? "Document introuvable ou inaccessible." : "Aucun document validé."}</p>}
        <ul>{list.data?.items.map(row => (
          <li key={row._id}>
            <div><strong>{row.title}</strong><small>{row.agentName} · {formatDate(row.issuedAt)}</small></div>
            <DownloadControl fileName={`${row.kind}.pdf`} iconOnly download={options => downloadFile(
              `/employment-documents/${row._id}/file`, `${row.kind}.pdf`, options,
            )} />
            {canIssue && communicationsAllowed && (row.communicationId
              ? <Link to="/piece-transfers" title="Document partagé">Partagé</Link>
              : <button type="button" title="Partager dans Communication" aria-label={`Partager ${row.title} dans Communication`}
                  disabled={Boolean(row.shareState) || share.isPending} onClick={() => share.mutate(row._id)}>
                  <Send size={12} aria-hidden="true" />
                </button>)}
            {share.isError && share.variables === row._id && <p role="alert">{getApiErrorMessage(share.error)}</p>}
          </li>
        ))}</ul>
        {(list.data?.pages ?? 1) > 1 && (
          <footer className="employment-pagination">
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédent</button>
            <span>Page {page} sur {list.data?.pages}</span>
            <button type="button" disabled={page >= (list.data?.pages ?? 1)} onClick={() => setPage(page + 1)}>Suivant</button>
          </footer>
        )}
      </section>
    </section>
  );
}

export default function EmploymentDocumentsPage() {
  const certificate = Boolean(useMatch("/certificats"));
  return <EmploymentDocuments key={String(certificate)} certificate={certificate} />;
}
