import { extractTemplateVariables, renderTemplate } from '../template.util';

describe('template.util', () => {
  describe('extractTemplateVariables', () => {
    it('extracts unique variables in order of appearance', () => {
      const template = 'Olá {{nome}}, seu pedido {{ pedido }} saiu. Obrigado, {{nome}}!';

      expect(extractTemplateVariables(template)).toEqual(['nome', 'pedido']);
    });

    it('returns an empty list when the template has no placeholders', () => {
      expect(extractTemplateVariables('Mensagem fixa de boas-vindas.')).toEqual([]);
    });

    it('ignores malformed placeholders', () => {
      const template = '{{}} {{ nome inválido }} {{nome-com-hifen}} {{ nome_valido }} {{123}}';

      expect(extractTemplateVariables(template)).toEqual(['nome_valido', '123']);
    });
  });

  describe('renderTemplate', () => {
    it('replaces placeholders with string and number values', () => {
      const template = 'Olá {{nome}}, seu pedido {{ pedido }} saiu para entrega.';

      expect(renderTemplate(template, { nome: 'João', pedido: 12345 })).toBe(
        'Olá João, seu pedido 12345 saiu para entrega.',
      );
    });

    it('replaces every occurrence of a repeated placeholder', () => {
      expect(renderTemplate('{{nome}} -> {{nome}}', { nome: 'Maria' })).toBe('Maria -> Maria');
    });

    it('replaces missing values with an empty string', () => {
      expect(renderTemplate('Olá {{nome}}!', {})).toBe('Olá !');
    });

    it('does not interpret special replacement patterns such as $&', () => {
      expect(renderTemplate('Valor: {{valor}}', { valor: '$& $1 $$' })).toBe('Valor: $& $1 $$');
    });

    it('keeps malformed placeholders untouched', () => {
      expect(renderTemplate('{{ nome inválido }} {{nome}}', { nome: 'Ana' })).toBe(
        '{{ nome inválido }} Ana',
      );
    });
  });
});
