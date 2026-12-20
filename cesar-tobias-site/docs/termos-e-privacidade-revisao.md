# Termos de uso, privacidade e contrato de tratamento de dados — o que revisar antes de publicar

Os textos (`termos-de-uso.html`, `dpa.html`, `privacidade.html`) são **rascunhos** preparados em 20/12/2026. Revise e ajuste antes
de publicar. A versão que o advogado aceita é **2026-12-20** (constante `VERSAO_TERMOS` no `cadastro-advogado.html` e
`tenants.VERSAO_TERMOS` na Lambda): **mude as duas juntas** sempre que o texto mudar.

## Decisões que são suas (escolhi um padrão; troque se quiser)

| Tema | Padrão escrito | Onde |
|---|---|---|
| Foro | Comarca de Macapá/AP | Termos 13, DPA 11 |
| Limite de responsabilidade | Valor pago nos 12 meses anteriores; sem responsabilidade por prazo perdido | Termos 11 |
| Aviso de mudança de preço/termos | 30 dias | Termos 8 e 12 |
| Saída | 30 dias para pedir cópia dos dados; depois exclusão definitiva | Termos 9, DPA 9 |
| Aviso de incidente ao cliente | Em regra em até 48 h | DPA 8 |
| Encarregado | César Tobias, e-mail `cesartobiasadvogado@gmail.com` (troque por e-mail do domínio quando existir) | Privacidade 9, DPA 12 |
| Fase beta | Sem garantia de disponibilidade; recursos podem mudar | Termos 7 |
| Preço | "conforme convite ou proposta" (nada fixo) | Termos 8 |

## Coisas que escrevi e que o sistema precisa cumprir (confira)

1. **Exclusão definitiva apaga também credenciais, WhatsApp, chave de cobrança e cópias de segurança do banco.** O código existe
   (`exclusao_escritorio.py`), mas a role da Lambda ainda **não tem** as permissões de AWS para apagar parâmetros do SSM e versões
   do S3. Falta a sua autorização para concedê-las e **ensaiar a exclusão com um escritório de teste** antes de prometer isso.
2. **"Cópias de segurança" de escritórios**: o backup do banco por escritório é apagado na exclusão. Não prometi prazo de expiração
   de backups genéricos porque hoje o bucket não tem regra de expiração.
3. **Exportação de dados**: a promessa é "mediante pedido, em formato estruturado". Hoje é manual; não há botão.
4. **Segundo fator**: o texto diz "opção de segundo fator" (existe, mas é opcional para usuários comuns).
5. **Acesso do VERO ao conteúdo**: o texto diz que só ocorre para suporte, segurança, ordem legal ou execução do contrato. Confirme
   que é a prática que você quer assumir.

## Fatos a verificar (não confirmei)

- **Anthropic e AssemblyAI não usam o conteúdo para treinar modelos** nas modalidades que você contratou: confira nos termos de cada
  um. O texto não afirma isso; diz só que o conteúdo é usado para gerar a resposta pedida.
- **Servidor da Evolution API (WhatsApp)**: não sei onde está hospedado; o DPA o descreve como "operado pelo VERO" com local
  "conforme o provedor". Ajuste com o local real.
- **Neon**: projeto "Plataforma Cesar Tobias" na região AWS `us-east-2` (Ohio), conforme listagem do Neon. Retenção de histórico
  (PITR) de 6 horas.
- **Telegram** só é usado nos gastos do dono; não consta da lista de suboperadores dos escritórios. Se passar a tratar dados de
  escritórios, inclua.
- **Transferência internacional (LGPD art. 33)**: o texto se apoia em "cláusulas e políticas dos prestadores". Se você preferir
  outra hipótese (por exemplo, consentimento específico), troque.

## Ainda não coberto

- Relatório de impacto (RIPD) das triagens com dados de saúde.
- Procedimento interno de incidente (1 página) e comunicação à ANPD.
- E-mail do domínio para privacidade/suporte.
- O Google pedirá, na verificação do app, a URL da política de privacidade (`/privacidade.html`) e a dos termos.
