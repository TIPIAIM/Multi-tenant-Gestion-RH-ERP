/* @jsxRuntime automatic */
import { useRoadmapDialog } from "./use-roadmap-dialog";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  FileText,
  Layers3,
  LoaderCircle,
  Plus,
  Save,
  Target,
  Users,
  Trash2,
  X,
} from "lucide-react";
import type {
  CreateRoadmapInput,
  Roadmap,
  RoadmapItemInput,
  UpdateRoadmapInput,
} from "../../features/roadmaps/roadmap.types";
import {
  buildInitialState,
  createEmptyItem,
  initialExpandedItem,
  isValidItem,
  itemStatus,
  sanitizeItems,
  type RoadmapFormState,
} from "./roadmap-editor-state";

type RoadmapEditorModalProps = {
  roadmap?: Roadmap | null;
  autoApprove?: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSave: (
    input: CreateRoadmapInput | UpdateRoadmapInput,
    submit: boolean,
  ) => Promise<void>;
};

const statusLabels = {
  empty: "À renseigner",
  incomplete: "À compléter",
  ready: "Prête",
};

export default function RoadmapEditorModal({
  roadmap,
  autoApprove = false,
  isSubmitting,
  errorMessage,
  onClose,
  onSave,
}: RoadmapEditorModalProps) {
  const dialogRef = useRef<HTMLElement>(null);
  useRoadmapDialog(dialogRef, onClose, isSubmitting);

  const [formState, setFormState] = useState<RoadmapFormState>(
    () => buildInitialState(roadmap),
  );
  const [expandedId, setExpandedId] = useState<string | null>(
    () => initialExpandedItem(formState.items),
  );
  const [identityOpen, setIdentityOpen] = useState(true);
  const [clientError, setClientError] = useState<string | null>(null);
  const pendingFocus = useRef<string | null>(null);

  // After inserting, finishing or removing an objective, keep the next
  // useful control in view within the modal, without moving the page.
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const element = document.getElementById(pendingFocus.current);
    pendingFocus.current = null;
    if (element instanceof HTMLElement && dialogRef.current?.contains(element)) {
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [expandedId, formState.items]);

  const sanitizedItems = useMemo(
    () => sanitizeItems(formState.items),
    [formState.items],
  );

  const validItemCount = useMemo(
    () => sanitizedItems.filter(isValidItem).length,
    [sanitizedItems],
  );

  const validTitle = formState.title.trim().length >= 5;
  const validYear = Number(formState.calendarYear) >= 2020 && Number(formState.calendarYear) <= 2200;
  const incompleteCount = sanitizedItems.length - validItemCount;
  const canSubmit = !isSubmitting && validTitle && validYear &&
    validItemCount >= 1 && incompleteCount === 0;

  const readinessMessage = !validTitle
    ? "Intitulé : 5 caractères minimum."
    : !validYear
      ? "Vérifiez l’année (2020–2200)."
      : incompleteCount
        ? `${incompleteCount} objectif${incompleteCount > 1 ? "s" : ""} à compléter.`
        : validItemCount === 0
          ? "Renseignez au moins un objectif et son KPI."
          : `${validItemCount} objectif${validItemCount > 1 ? "s prêts" : " prêt"} à enregistrer.`;

  function updateField(
    key: keyof Omit<RoadmapFormState, "items">,
    value: string,
  ): void {
    setFormState((current) => ({ ...current, [key]: value }));
    setClientError(null);
  }

  function updateItem(
    localId: string,
    key: keyof RoadmapItemInput,
    value: string,
  ): void {
    setFormState((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.localId === localId ? { ...item, [key]: value } : item,
      ),
    }));
    setClientError(null);
  }

  function addItem(): void {
    const item = createEmptyItem();
    pendingFocus.current = `roadmap-objective-title-${item.localId}`;
    setFormState((current) => ({ ...current, items: [...current.items, item] }));
    setExpandedId(item.localId);
    setClientError(null);
  }

  function finishItem(): void {
    pendingFocus.current = "roadmap-add-objective";
    setExpandedId(null);
  }

  function removeItem(localId: string): void {
    const index = formState.items.findIndex((item) => item.localId === localId);
    const items = formState.items.length <= 1
      ? [createEmptyItem()]
      : formState.items.filter((item) => item.localId !== localId);
    const next = items[Math.min(index, items.length - 1)];
    if (formState.items.length <= 1) {
      setExpandedId(next.localId);
      pendingFocus.current = `roadmap-objective-title-${next.localId}`;
    } else {
      if (expandedId === localId) setExpandedId(null);
      pendingFocus.current = `roadmap-objective-toggle-${next.localId}`;
    }
    setFormState((current) => ({ ...current, items }));
    setClientError(null);
  }

  async function submitForm(event: FormEvent<HTMLFormElement>, shouldSubmit: boolean): Promise<void> {
    event.preventDefault();
    setClientError(null);

    const items = sanitizeItems(formState.items);

    if (formState.title.trim().length < 5) {
      setIdentityOpen(true);
      setClientError("L'intitulé de la feuille de route doit contenir au moins 5 caractères.");
      return;
    }

    if (!items.length) {
      setClientError("Ajoutez au moins une ligne avec une action et un KPI attendu.");
      return;
    }

    if (items.some((item) => !isValidItem(item))) {
      setExpandedId(formState.items.find((item) => itemStatus(item) === "incomplete")?.localId ?? null);
      setClientError("Chaque ligne conservée doit avoir une action d'au moins 3 caractères et un KPI d'au moins 2 caractères.");
      return;
    }

    const baseInput = {
      title: formState.title.trim(),
      overview: formState.overview.trim() || undefined,
      items,
    };

    try {
      await onSave(
        roadmap ? baseInput : { ...baseInput, calendarYear: Number(formState.calendarYear) },
        shouldSubmit,
      );
    } catch {
      // L'erreur API est affichée par la page.
    }
  }

  const displayedError = clientError ?? errorMessage;

  return (
    <div className="roadmap-modal-layer roadmap-editor-layer" role="presentation">
      <button
        className="roadmap-modal-backdrop"
        type="button"
        aria-label="Fermer la fenêtre"
        onClick={onClose}
        disabled={isSubmitting}
      />

      <section
        ref={dialogRef}
        tabIndex={-1}
        className="roadmap-modal roadmap-editor-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="roadmap-editor-title"
      >
        <header className="roadmap-modal-header roadmap-editor-header">
          <div className="roadmap-editor-heading">
            <span className="roadmap-editor-icon"><FileText size={21} aria-hidden="true" /></span>
            <div>
              <h3 id="roadmap-editor-title">
                {roadmap ? `Modifier ${roadmap.reference}` : "Nouvelle feuille de route"}
              </h3>
              <span className="roadmap-editor-subtitle">Plan annuel · {formState.calendarYear || "Année à définir"}</span>
            </div>
          </div>
          <button
            data-ui-action="compact"
            className="roadmap-icon-button"
            type="button"
            aria-label="Fermer"
            onClick={onClose}
            disabled={isSubmitting}
            aria-busy={isSubmitting}
          >
            <X size={20} />
          </button>
        </header>

        {displayedError && (
          <div className="roadmap-form-error roadmap-editor-error" role="alert">
            <CircleAlert size={18} aria-hidden="true" />
            <span>{displayedError}</span>
          </div>
        )}

        <form className="roadmap-form roadmap-editor-form" onSubmit={(event) => void submitForm(event, false)}>
          <div className="roadmap-editor-scroll">
            {roadmap?.assignedToUserId && (
              <section className="roadmap-assignment-panel">
                <div className="roadmap-assignment-heading"><Users size={19} aria-hidden="true" /><strong>Destinataire historique</strong></div>
                <div className="roadmap-assignment-recipient">
                  <strong>{roadmap.assignedServiceName}</strong>
                  <span>{roadmap.assignedDirectionName} · {roadmap.assignedToName}</span>
                </div>
              </section>
            )}
            <section className="roadmap-form-section roadmap-editor-identity">
              <button
                className="roadmap-editor-identity-toggle"
                type="button"
                aria-expanded={identityOpen}
                aria-controls="roadmap-editor-identity-fields"
                onClick={() => setIdentityOpen((open) => !open)}
              >
                <FileText size={18} aria-hidden="true" />
                <span className="roadmap-editor-identity-heading">
                  <strong>Informations générales</strong>
                  {!identityOpen && <small>{formState.title.trim() || "Intitulé à renseigner"}</small>}
                </span>
                <ChevronDown size={18} className="roadmap-editor-chevron" aria-hidden="true" />
              </button>

              <div id="roadmap-editor-identity-fields" hidden={!identityOpen}>
                <div className="roadmap-form-grid">
                  <label className="roadmap-form-field">
                    <span>Année *</span>
                    <input
                      type="number"
                      min={2020}
                      max={2200}
                      value={formState.calendarYear}
                      onChange={(event) => updateField("calendarYear", event.target.value)}
                      onInvalid={() => setIdentityOpen(true)}
                      disabled={Boolean(roadmap) || isSubmitting}
                      required
                    />
                  </label>

                  <label className="roadmap-form-field roadmap-form-field-wide">
                    <span>Intitulé *</span>
                    <input
                      value={formState.title}
                      onChange={(event) => updateField("title", event.target.value)}
                      placeholder="Ex. Feuille de route annuelle Direction des opérations"
                      disabled={isSubmitting}
                      required
                    />
                  </label>

                  <label className="roadmap-form-field roadmap-form-field-full">
                    <span>Présentation générale <small>Facultatif</small></span>
                    <textarea
                      rows={2}
                      value={formState.overview}
                      onChange={(event) => updateField("overview", event.target.value)}
                      placeholder="Priorités stratégiques et contexte de l’année…"
                      disabled={isSubmitting}
                    />
                  </label>
                </div>
                <p className="roadmap-editor-help">{roadmap?.assignedToUserId ? "Le destinataire historique ne peut pas être modifié." : "Cette feuille de route est rattachée à votre propre compte."}</p>
              </div>
            </section>

            <section className="roadmap-form-section roadmap-editor-objectives">
              <div className="roadmap-editor-objectives-heading">
                <div className="roadmap-editor-objectives-title">
                  <Layers3 size={20} aria-hidden="true" />
                  <div>
                    <h4>Objectifs <span className="roadmap-editor-count">{formState.items.length}</span></h4>
                    <p>Action et KPI requis. Les lignes vides sont ignorées.</p>
                  </div>
                </div>
                <div className="roadmap-editor-progress" role="status">
                  <CheckCircle2 size={16} aria-hidden="true" />
                  <span>{validItemCount}/{formState.items.length} prêts</span>
                </div>
              </div>

              <div className="roadmap-lines-list">
                {formState.items.map((item, index) => {
                  const isOpen = expandedId === item.localId;
                  const status = itemStatus(item);
                  const contentId = `roadmap-objective-fields-${item.localId}`;
                  const toggleId = `roadmap-objective-toggle-${item.localId}`;

                  return (
                    <article className={`roadmap-line-card roadmap-objective-card${isOpen ? " is-open" : ""}`} key={item.localId}>
                      <div className="roadmap-objective-header">
                        <button
                          id={toggleId}
                          type="button"
                          className="roadmap-objective-toggle"
                          aria-expanded={isOpen}
                          aria-controls={contentId}
                          onClick={() => setExpandedId(isOpen ? null : item.localId)}
                        >
                          <span className="roadmap-objective-number">{String(index + 1).padStart(2, "0")}</span>
                          <span className="roadmap-objective-summary">
                            <strong>{item.title.trim() || `Objectif ${index + 1}`}</strong>
                            {!isOpen && (
                              <small>
                                {item.kpiLabel.trim() ? `KPI : ${item.kpiLabel.trim()}` : "KPI à renseigner"}
                                {item.plannedPeriod?.trim() ? ` · ${item.plannedPeriod.trim()}` : ""}
                                {item.dueDate ? ` · ${item.dueDate.split("-").reverse().join("/")}` : ""}
                              </small>
                            )}
                          </span>
                          <span className={`roadmap-objective-status is-${status}`}>
                            {status === "ready" ? <CheckCircle2 size={15} aria-hidden="true" /> : status === "incomplete" ? <CircleAlert size={15} aria-hidden="true" /> : <Target size={15} aria-hidden="true" />}
                            <span>{statusLabels[status]}</span>
                          </span>
                          <ChevronDown size={17} className="roadmap-editor-chevron" aria-hidden="true" />
                        </button>
                        <button
                          className="roadmap-objective-delete"
                          type="button"
                          aria-label={`Supprimer la ligne ${index + 1}`}
                          title="Retirer cet objectif"
                          onClick={() => removeItem(item.localId)}
                          disabled={isSubmitting}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>

                      <div id={contentId} hidden={!isOpen} aria-labelledby={toggleId} className="roadmap-objective-content">
                        {isOpen && (
                          <>
                            <div className="roadmap-line-grid">
                              <label className="roadmap-form-field roadmap-form-field-full">
                                <span>Action / objectif *</span>
                                <input
                                  id={`roadmap-objective-title-${item.localId}`}
                                  value={item.title}
                                  onChange={(event) => updateItem(item.localId, "title", event.target.value)}
                                  placeholder="Ex. Mettre à jour le référentiel des agents"
                                  disabled={isSubmitting}
                                />
                              </label>

                              <label className="roadmap-form-field roadmap-form-field-full">
                                <span>KPI attendu * <small>Preuve à déposer après validation</small></span>
                                <input
                                  value={item.kpiLabel}
                                  onChange={(event) => updateItem(item.localId, "kpiLabel", event.target.value)}
                                  placeholder="Ex. Référentiel validé et publié"
                                  disabled={isSubmitting}
                                />
                              </label>

                              <label className="roadmap-form-field">
                                <span>Période prévue</span>
                                <input
                                  value={item.plannedPeriod ?? ""}
                                  onChange={(event) => updateItem(item.localId, "plannedPeriod", event.target.value)}
                                  placeholder="Ex. T1 / Janvier–Mars"
                                  disabled={isSubmitting}
                                />
                              </label>

                              <label className="roadmap-form-field">
                                <span>Échéance</span>
                                <input
                                  type="date"
                                  value={item.dueDate ?? ""}
                                  onChange={(event) => updateItem(item.localId, "dueDate", event.target.value)}
                                  disabled={isSubmitting}
                                />
                              </label>

                              <label className="roadmap-form-field roadmap-form-field-full">
                                <span>Description <small>Facultatif</small></span>
                                <textarea
                                  rows={2}
                                  value={item.description ?? ""}
                                  onChange={(event) => updateItem(item.localId, "description", event.target.value)}
                                  placeholder="Livrable, méthode ou résultat attendu…"
                                  disabled={isSubmitting}
                                />
                              </label>
                            </div>
                            <div className="roadmap-objective-actions">
                              <small>{status === "ready" ? "La ligne reste dans le formulaire." : "Action : 3 caractères · KPI : 2 caractères minimum."}</small>
                              <button
                                className="roadmap-objective-finish"
                                type="button"
                                onClick={finishItem}
                                disabled={isSubmitting || status !== "ready"}
                              >
                                <Check size={16} aria-hidden="true" />
                                Terminer la ligne
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              <button
                id="roadmap-add-objective"
                className="roadmap-add-line-button roadmap-editor-add"
                type="button"
                onClick={addItem}
                disabled={isSubmitting}
              >
                <Plus size={19} aria-hidden="true" />
                <span>Ajouter une ligne</span>
              </button>
            </section>
            <div className="roadmap-form-note roadmap-editor-note">
              <Target size={16} aria-hidden="true" />
              <span>La progression est calculée automatiquement selon les objectifs réalisés.</span>
            </div>
          </div>

          <div className="roadmap-editor-bottom">
            <div className={`roadmap-editor-readiness${canSubmit ? " is-ready" : ""}`} role="status">
              {canSubmit ? <CheckCircle2 size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
              <span>{isSubmitting ? "Enregistrement en cours…" : autoApprove && canSubmit ? "La confirmation valide automatiquement votre feuille." : readinessMessage}</span>
            </div>
            <footer className="roadmap-modal-footer roadmap-editor-footer">
              <button
                className="roadmap-cancel-button"
                title="Fermer sans enregistrer"
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
              >
                Annuler
              </button>
              <button
                className="roadmap-secondary-action"
                title="Enregistrer le brouillon sans le soumettre"
                type="submit"
                disabled={!canSubmit}
              >
                {isSubmitting ? <LoaderCircle size={17} className="is-spinning" /> : <Save size={17} aria-hidden="true" />}
                <span>{isSubmitting ? "Enregistrement..." : "Enregistrer"}</span>
              </button>
              <button
                className="roadmap-primary-button"
                title={autoApprove ? "Enregistrer et valider automatiquement" : "Enregistrer et soumettre pour validation"}
                type="button"
                disabled={!canSubmit}
                onClick={() => {
                  const fakeEvent = { preventDefault() {} } as FormEvent<HTMLFormElement>;
                  void submitForm(fakeEvent, true);
                }}
              >
                <CalendarDays size={17} aria-hidden="true" />
                <span>{autoApprove ? "Enregistrer et valider" : "Enregistrer et soumettre"}</span>
              </button>
            </footer>
          </div>
        </form>
      </section>
    </div>
  );
}
