# Conector da Claude (e da Gemini de linha de comando) para o banco de jurisprudência

Rota: `https://www.cesartobias.adv.br/api/mcp` (arquivo `api/mcp.js`).

## O que faz

Deixa a Claude pesquisar o banco "VERO Jurisprudência" enquanto escreve uma peça. Quatro ferramentas, todas só leitura:

- `contar_por_tribunal`: quantos precedentes e acórdãos a pesquisa acha em cada tribunal.
- `pesquisar_acordaos`: acórdãos do STJ, TJAP, TNU ou TRT8 (20 por página), com filtros de período, órgão, relator e resultado.
- `pesquisar_precedentes`: precedentes qualificados (STF, STJ, TST, TNU, TRF1, TRT8, TJAP) e súmulas/OJs/PNs do TST.
- `ler_julgado`: a ementa (ou tese) completa de um julgado pelo id que a pesquisa devolveu.

Usa as mesmas funções da aba Jurisprudência (`api/jurisprudencia.js`) e o mesmo usuário só leitura do banco
(`JURIS_LEITURA_URL`). Não há SQL livre. Não toca o banco da VERO, o Lambda nem a AWS. O banco de jurisprudência não
tem dado de cliente; a orientação dada à Claude é pesquisar pela tese, nunca pelo nome do cliente.

## Acesso

- Variável `MCP_CHAVE` na Vercel (Production), com pelo menos 32 caracteres. Sem ela o conector responde "desligado".
- A Claude manda a chave no endereço: `https://www.cesartobias.adv.br/api/mcp?chave=<chave>` (o conector
  personalizado da Claude não aceita cabeçalho fixo).
- A Gemini de linha de comando pode mandar no cabeçalho `Authorization: Bearer <chave>`.
- Para cortar o acesso: trocar ou apagar a `MCP_CHAVE` na Vercel e publicar de novo (variável nova só vale em
  publicação nova).
- Limite de 60 pedidos por minuto por instância da função.

Gerar a chave no PowerShell (vai direto para a área de transferência, sem aparecer na tela):

```powershell
([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')) | Set-Clipboard
```

## Ligar na Claude

Configurações > Conectores > Adicionar conector personalizado. Nome: "Jurisprudência VERO". URL: o endereço com a
chave. Sem OAuth.

## Ligar na Gemini de linha de comando

Em `%USERPROFILE%\.gemini\settings.json`:

```json
{
  "mcpServers": {
    "jurisprudencia": {
      "httpUrl": "https://www.cesartobias.adv.br/api/mcp",
      "headers": { "Authorization": "Bearer <chave>" }
    }
  }
}
```

## Custo e banco

Cada pesquisa acorda o banco do Neon (0,25 CU), que volta a dormir depois de alguns minutos parado. Nenhuma tabela,
usuário ou função nova no banco.
