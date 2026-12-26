# Shell Monitor per OpenCode Desktop

[![Versione](https://img.shields.io/github/v/release/IlTeo285/opencode-shell-monitor?color=22815a)](https://github.com/IlTeo285/opencode-shell-monitor/releases/latest)
[![Licenza MIT](https://img.shields.io/badge/licenza-MIT-blue)](LICENSE)
[![OpenCode Desktop V2](https://img.shields.io/badge/OpenCode_Desktop-V2-535b70)](https://opencode.ai/docs/build/plugins/gui/)
[![Italiano e inglese](https://img.shields.io/badge/UI-IT_%C2%B7_EN-7756b6)](README.md)

[English](README.md) · [Scarica la versione 0.2.0](https://github.com/IlTeo285/opencode-shell-monitor/releases/download/v0.2.0/shell-monitor-0.2.0.zip)

Plugin GUI per OpenCode Desktop V2. Il comando `/shells` o **Ctrl+P → Shell Monitor** apre il pannello **Shells**.

<img src="docs/demo.gif" width="660" alt="Demo: apertura del log, pausa, filtro e annullamento di una richiesta di arresto.">

Demo in inglese con dati simulati. [Schermata in italiano](docs/shells.png) · [Anteprima a 260 px](docs/compact.png)

Il plugin segue la lingua di Desktop: se scegli italiano, si aggiornano pannello, filtri, avvisi e conferme. Per tutte le altre lingue usa l'inglese. I comandi e i log restano invariati.

## Uso

I pulsanti compatti hanno icone e descrizioni al passaggio del mouse. Sulla destra di ogni scheda, il terminale apre il log e il quadrato rosso richiede l'arresto. Se lo spazio verticale è ridotto, il log occupa il pannello: chiudilo con la × per tornare all'elenco.

- Le intestazioni raggruppano le schede per sessione e subagente. La freccia ↗ apre la conversazione. Un clic sull'intestazione della scheda mostra il comando completo e il modello configurato, se disponibile. La durata usa l'orologio locale per le shell in corso e può risentire dello scarto rispetto a un server remoto.
- **Filtri** cerca comando, titolo, agente, cartella o PID. Limita la vista alla sessione con i suoi figli, a una directory di progetto o a uno stato. Le attive precedono le altre. L'ordinamento per avvio è applicato entro i gruppi. Il colore dell'indicatore cambia dopo 5 minuti.
- **Log** apre stdout e stderr combinati. **Pausa** congela testo e copia mentre la raccolta prosegue, **Segui** riprende dalla coda. Il filtro è per riga, senza distinzione di maiuscole. **Copia** scrive le righe filtrate negli appunti. **Espandi** dedica il pannello al log.
- **Stop** chiede conferma. Per un job in background si usa la cancellazione di OpenCode. Senza job si ricontrolla la shell e si usa `DELETE /api/shell/{id}`: l'operazione elimina anche l'output conservato dal server. Copialo prima se serve. Se il servizio job è irraggiungibile, il monitor rinuncia all'arresto. Nessun comando è inviato al terminale.

## Copertura e privacy

Solo shell gestite dal server OpenCode della finestra. Il monitor combina `/api/experimental/job`, `/api/session/active`, `/api/shell` nella directory corrente e in quelle individuate, ed eventi `shell.*`. I job e i metadati associano la shell alla conversazione. Una shell priva di associazione resta separata. I terminali interattivi, i processi esterni e le directory non individuabili non sono coperti. Comandi brevissimi possono sfuggire al rilevamento. L'API dei job è sperimentale.

Elenco ogni 2 s a pannello visibile, log selezionato ogni 500 ms salvo errori o richieste in corso. Lettura con cursore in byte, buffer di 65.536 unità UTF-16: se resta molto indietro passa agli ultimi 32 KiB e indica **coda**. La disponibilità dopo l'uscita dipende dal server. Lo storico è in memoria: fino a 50 shell concluse più l'eventuale selezione, sei inizialmente visibili. Cambiando scheda si sospendono le letture e si conservano fino a quattro viste recenti con filtri e metadati (100 righe per vista). Chiudendo il pannello si libera la vista. Nessun invio a Notion. I comandi e i log possono contenere dati riservati: controllali prima di condividerli.

## Installazione e verifica

Estrai la cartella `shell-monitor` dello ZIP in `~/.config/opencode/plugins/`, oppure copia tutto il contenuto di `gui/` in `~/.config/opencode/plugins/shell-monitor/`. Includi `locales/` anche quando aggiorni dalla 0.1.x. In **Settings → Extensions → Plugins** abilita **Shell Monitor** e approva `server-write`, permesso esteso necessario per interrompere le shell. Dopo modifiche ai file può servire **Reload** e una nuova approvazione. Per disabilitare usa l'interruttore; per disinstallare elimina solo la cartella di questo plugin. Le shell in corso continueranno a funzionare.

Node 24: `npm ci --ignore-scripts` e `npm test` per controllo TypeScript e test con servizi simulati. Nessuna dipendenza npm richiesta a runtime. Riferimento: [API plugin GUI](https://opencode.ai/docs/build/plugins/gui/), contratto 1.22, tipi 2.6.7.

## Licenza

[MIT](LICENSE) © 2026 IlTeo285
