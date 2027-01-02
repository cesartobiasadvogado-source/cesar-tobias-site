# Vocabulário da correção de digitação (api/_vocabulario-juris.js)

A pesquisa de jurisprudência corrige erro de digitação com uma lista de palavras tirada das próprias ementas.
A lista é um arquivo do site: nada muda no banco.

Como foi gerada (02/01/2027), só leitura, em cada banco:

```sql
SELECT string_agg(word || ':' || ndoc, ' ')
  FROM ts_stat($$SELECT to_tsvector('simple', public.f_unaccent(lower(ementa))) FROM acordao TABLESAMPLE SYSTEM (25)$$)
 WHERE length(word) BETWEEN 4 AND 30 AND word ~ '^[a-z]+$' AND ndoc >= 3;
```

- Banco principal: a mesma consulta com `UNION ALL SELECT to_tsvector('simple', public.f_unaccent(lower(coalesce(questao,'') || ' ' || coalesce(tese,'')))) FROM precedente`.
- Bancos do TRT8 e do TRF1: a consulta acima.
- Sentenças ficaram de fora (têm mais nomes de partes).
- As contagens dos bancos são somadas; ficam as palavras com 5 ou mais, da mais frequente para a menos.

Para refazer, rode a consulta, some as contagens e grave as palavras separadas por espaço no `module.exports` do arquivo.
