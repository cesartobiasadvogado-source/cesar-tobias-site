# Termos de uso, privacidade e contrato de dados: situação da revisão

Revisão de 24/12/2026 sobre os rascunhos de 20/12/2026. Os três textos (`termos-de-uso.html`, `privacidade.html`,
`dpa.html`) continuam **RASCUNHO**: só publicar com aprovação do advogado responsável.

## Campos em aberto

Estão marcados com `class="campo"` (fundo amarelo). O teste `tests/termos-e-aceite.test.js` falha se a marca de rascunho
for retirada com algum campo por preencher.

- CPF ou CNPJ e endereço profissional. Decidido em 24/12/2026: o escritório fornece a plataforma por enquanto. Se passar a uma empresa, rever a identificação das partes, Termos 1.4 e 5.3, DPA 3.4 e o fundamento da guarda de registros de acesso (Marco Civil, art. 15).
- Nome completo do encarregado.
- Piso do limite de responsabilidade (sugestão: R$ 10.000,00).
- Mecanismo da transferência internacional de cada prestador (LGPD, art. 33).
- País do servidor de integração do WhatsApp.
- Data em que o uso dos áudios para treinamento foi recusado na AssemblyAI (ou texto novo, se a transcrição passar aos servidores europeus).

## O que o sistema precisa cumprir antes da publicação

| Promessa do texto | Situação em 24/12/2026 |
|---|---|
| Exclusão definitiva (DPA 10) | Código pronto; `exclusao-de-escritorio.md` (Lambda) registra que faltam `ssm:DeleteParameter`, `s3:ListBucketVersions` e `s3:DeleteObjectVersion`, e o ensaio com escritório de teste |
| Não excluir antes de 30 dias, salvo pedido (Termos 11.4, DPA 10.2) | Compromisso de conduta: a tela avisa (PR 8), o servidor não trava. Quem exclui confere o prazo e guarda o pedido de antecipação |
| Guardar prova do aceite por até 10 anos (Termos 15) | O aceite fica no cadastro e é apagado com ele |
| Apagar e-mails do PJe Push (DPA 10.2) | Não há rotina; é manual |
| Registros de acesso por 6 meses (Privacidade 8) | Logs da Lambda sem prazo definido; a auditoria do banco é apagada na exclusão |
| Novo aceite quando a mudança restringir direito (Termos 14.2) | Só há aceite no cadastro; até existir tela, colher por e-mail |
| Três permissões do Google (Privacidade 3) | Depende dos PRs 7 (site) e 3 (Lambda) |
| Inteligência artificial só com a Anthropic (Privacidade 5) | Confirmar que `LLM_PROVEDORES` não está ativo com Bedrock ou Gemini; se estiver, incluir na lista |

## Ao publicar

1. Trocar a versão: o texto mudou, então `2026-12-20` não pode continuar identificando-o. Mudar juntos `VERSAO_TERMOS` em
   `cadastro-advogado.html`, `VERSAO_TERMOS` em `tenants.py` (Lambda) e a versão nas três páginas.
2. Trocar "Minuta revisada em" por "Última atualização:" e retirar o comentário RASCUNHO.
3. Publicar o site antes da Lambda (`docs/convite-e-aprovacao.md` da Lambda).

## Ainda não coberto

- Relatório de impacto (RIPD) das triagens com dados de saúde.
- Procedimento interno de incidente e registro por 5 anos (Resolução CD/ANPD nº 15/2024, art. 10).
- Aviso de consentimento antes do Google Analytics.
