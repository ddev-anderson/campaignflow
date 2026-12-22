const TEMPLATE_VARIABLE_SOURCE = String.raw`\{\{\s*([a-zA-Z0-9_]+)\s*\}\}`;

/**
 * Extrai os nomes únicos das variáveis presentes no template, na ordem em que aparecem.
 * Placeholders malformados (ex.: "{{ nome inválido }}") são ignorados.
 */
export function extractTemplateVariables(template: string): string[] {
  const regex = new RegExp(TEMPLATE_VARIABLE_SOURCE, 'g');
  const names: string[] = [];
  const seen = new Set<string>();

  for (const match of template.matchAll(regex)) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }

  return names;
}

/**
 * Substitui os placeholders pelos valores das variáveis.
 * Valores ausentes são substituídos por string vazia (contatos válidos já foram previamente validados).
 */
export function renderTemplate(template: string, variables: Record<string, unknown>): string {
  const regex = new RegExp(TEMPLATE_VARIABLE_SOURCE, 'g');

  return template.replace(regex, (_match, name: string) => {
    const value = variables[name];
    return value === undefined || value === null ? '' : String(value);
  });
}
