import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { OwnerBootstrapError, prepareOwnerBootstrap, SAAS_OWNER_SLUG } from "../modules/saas/saas-owner-config.js";

async function run() {
  if (!stdin.isTTY || !stdout.isTTY) throw new OwnerBootstrapError("Lancez cette commande dans votre propre terminal interactif (PowerShell ou terminal VS Code), sans redirection ni journalisation.");
  const terminal = createInterface({ input: stdin, output: stdout });
  try {
    console.log("\nRH Plateforme — préparation du compte propriétaire SaaS (hors ligne)");
    console.log("Aucun compte n'est encore créé. Aucun accès à MongoDB n'est nécessaire.");
    const fullName = await terminal.question("Votre nom complet : ");
    const email = await terminal.question("Votre adresse email professionnelle : ");
    const { config, operatorPair, temporaryPassword } = await prepareOwnerBootstrap(fullName, email);
    console.log("\nDans Render > service API > Environment, ajoutez les deux variables suivantes :\n");
    console.log("KEY: SAAS_OPERATOR_ACCOUNTS\nVALUE:");
    console.log(operatorPair);
    console.log("\nKEY: SAAS_OWNER_BOOTSTRAP\nVALUE:");
    console.log(JSON.stringify(config));
    console.log("\nConservez ces informations de connexion PRIVÉES :");
    console.log(`Espace : ${SAAS_OWNER_SLUG}`);
    console.log(`Email : ${config.email}`);
    console.log(`Mot de passe temporaire (à changer à la première connexion) : ${temporaryPassword}`);
    console.log(`Lien : /login?tenant=${SAAS_OWNER_SLUG}`);
    console.log("\nNe partagez pas cette sortie et ne la collez jamais dans GitHub ou dans une conversation.");
    console.log("Après création réussie, gardez SAAS_OPERATOR_ACCOUNTS et retirez uniquement SAAS_OWNER_BOOTSTRAP.");
    console.log("Laissez SAAS_ENABLE_NEW_TRIALS désactivé pendant la mise en service.");
  } finally { terminal.close(); }
}

void run().catch(error => {
  console.error(error instanceof OwnerBootstrapError ? error.message : "Préparation impossible. Aucun compte n'a été créé.");
  process.exitCode = 1;
});
