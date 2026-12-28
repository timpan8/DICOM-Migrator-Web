# Bryggan: förslag på protokoll

Status: **ska byggas, men är inte påbörjad.** Väntar på att PowerShell-motorn är färdig. Protokollversion: `1`.

Bryggan är ett litet lokalt program som laddas ner från samma sida. Den använder PowerShell-versionens motor och gör det webbläsaren inte kan: pratar med PACS, läser diskar i full fart och minns vad som är gjort.

## Grundtanke: sökvägar, inte bilder

Sidan skickar **aldrig bilddata**. Bryggan läser filerna direkt från disken.

Webbläsaren känner inte till hela sökvägen till en vald mapp. Därför:

1. Sidan ber om en mapp (`POST /v1/roots`). **Bryggan öppnar Windows mappväljare**, och användaren väljer där. Sidan kan inte föreslå en egen sökväg.
2. Bryggan svarar med ett id och mappens namn, till exempel `r1` och `DICOM`.
3. Därefter pekar sidan ut filer med rot-id och sökväg inifrån mappen, plus storlek och ändringstid. Bryggan vägrar filer utanför roten och filer som har ändrats.

Med bryggan ansluten är det bäst att **låta den skanna också**. Den är mycket snabbare, resultatet finns kvar när fliken stängs och listor med miljoner rader hämtas en sida i taget.

## Hot och skydd

| Hot | Skydd |
|---|---|
| En annan dator når bryggan | Lyssnar bara på `127.0.0.1`. Aldrig `0.0.0.0` eller ett namn. Porten öppnas exklusivt |
| En annan webbsida anropar bryggan | `Origin` måste vara exakt den tillåtna adressen. Saknas den blir svaret 403. Alla anrop, även läsning, kräver nyckel |
| DNS rebinding | `Host` måste vara exakt `127.0.0.1:port`. Allt annat får 403 innan något tolkas |
| Formulär och `<img>` från andra sidor (CSRF) | Nyckeln ligger i ett eget huvud, aldrig i en kaka. Bara `POST` ändrar något, och bara `application/json` godtas |
| Ett annat program har tagit porten och låtsas vara bryggan | Bryggan måste bevisa att den kan parkopplingskoden innan sidan skickar något |
| Ett annat program eller en annan användare på samma dator | Nyckel på 256 bitar per session. Den hjälper mot andra användare. Mot ett skadligt program som körs som samma användare finns inget skydd |
| Sidan byts ut av någon som tagit över repot | Mappar väljs i bryggans eget fönster. Ett nytt PACS och varje sändning **godkänns i bryggans fönster**, som visar adress, AE-titel och antal. Då kan en utbytt sida inte skicka bilder till en egen server |
| Någon provar koder | Koden gäller en gång och i två minuter. Fem fel stänger parkopplingen |

Origin är bara schema, värd och port. På `namn.github.io` kan bryggan alltså inte skilja den här sidan från andra projekt på samma konto. **Egen domän eller egen organisation är ett krav innan bryggan används.**

## Parkoppling utan att skriva något

1. Användaren startar bryggan.
2. Bryggan slumpar en hemlighet på 256 bitar och öppnar sidan: `https://<sidan>/#bridge=<port>.<hemlighet>`. Delen efter `#` skickas aldrig till webbservern.
3. Sidan läser den och tar genast bort den ur adressfältet. Är sidan redan öppen i en annan flik får den fliken ta över, så att en skanning inte går förlorad.
4. Ömsesidigt bevis, utan att hemligheten skickas:
   - Sidan: `POST /v1/pair` med `{ v, nonceA }`
   - Bryggan: `{ v, nonceB, proof }` där `proof = HMAC-SHA256(hemlighet, "bridge" | port | origin | nonceA | nonceB)`
   - Sidan kontrollerar beviset och skickar `POST /v1/pair/confirm` med `HMAC-SHA256(hemlighet, "page" | port | origin | nonceA | nonceB)`
   - Båda räknar ut sessionsnyckeln: `HKDF-SHA256(hemlighet, nonceA | nonceB, "dicom-bridge-1")`
5. Därefter har varje anrop huvudet `X-Bridge-Key`. Nyckeln finns bara i flikens minne. Efter en omladdning öppnar bryggan sidan på nytt med ett klick.

Reserv om fel webbläsare öppnas: bryggan visar adressen med en knapp för att kopiera den.

En session åt gången. Bryggans fönster visar vilken sida som är ansluten och har knappen *Disconnect*.

## Webbläsarnas regler för lokala nätverk

Kontrollerat 2026-12-28 mot Chromes och Mozillas dokumentation. Måste provas igen när bryggan byggs.

- **Chrome och Edge** kräver sedan version 142 att användaren godkänner att en publik sida når den egna datorn (Local Network Access). Frågan ställs vid första `fetch`. Tillåtelsen kräver HTTPS, vilket GitHub Pages har.
- Från version 145 är tillståndet delat: `loopback-network` för den egna datorn och `local-network` för andra. Bryggan behöver bara det första. Sidan bör fråga `navigator.permissions.query` och förklara **innan** rutan visas.
- `http://127.0.0.1` från en HTTPS-sida räknas inte som blandat innehåll. Använd IP-adressen, inte `localhost`, som kan leda till IPv6 eller ett annat program. Anropet märks med `targetAddressSpace: "loopback"`. Värdet hette tidigare `local`, så stavningen ska kontrolleras mot aktuell version.
- Frågan ställs av sidan, inte av en worker. Första anropet görs därför från sidan. Service workern rör aldrig bryggan.
- Den äldre lösningen Private Network Access (`Access-Control-Allow-Private-Network`) är nedlagd och behövs inte.
- **Firefox** inför samma sorts fråga, enligt Mozilla stegvis från version 151.
- **Safari** är inte undersökt. Räkna inte med att det fungerar.
- Företag kan spärra eller tillåta detta med en policy. Går det inte att ansluta ska sidan säga det i klartext.

**CSP:** dagens sida har `connect-src 'none'`. Bryggan kräver ett undantag för `http://127.0.0.1:22240` till `22244`. Undantaget läggs i en **egen sida** (`send.html`), så att den vanliga sidan fortsatt inte kan ansluta någonstans.

## HTTP

- Portar: första lediga av 22240–22244. Bara HTTP/1.1.
- `Access-Control-Allow-Origin` är den exakta adressen, aldrig `*`. Dessutom `Vary: Origin`, `Cache-Control: no-store` och `X-Content-Type-Options: nosniff`.
- `OPTIONS` besvaras bara för tillåten Origin och Host, och avslöjar inget.
- Gränser: huvud 16 kB, innehåll 8 MB, tio sekunder per anrop, högst 16 anslutningar.
- Fel: `{ "error": { "code": "file-changed", "text": "…" } }`. Texten kan visas som den är.

| Anrop | Gör |
|---|---|
| `GET /v1/hello` | `{ app, v: [1], engine }`. Enda anropet utan nyckel. Avslöjar inget om datorn |
| `POST /v1/pair`, `/v1/pair/confirm` | Parkoppling |
| `POST /v1/roots` | Bryggan visar mappväljaren. Svar: `{ id, name, free }` |
| `POST /v1/scans` | Skannar en rot. Svar: jobb-id |
| `GET /v1/scans/{id}/files?filter=&after=&limit=` | En sida ur resultatet |
| `GET /v1/pacs` | PACS som är godkända i bryggan, utan lösenord |
| `POST /v1/pacs` | Föreslår ett PACS. Gäller först när användaren godkänt det i bryggans fönster |
| `POST /v1/pacs/{id}/test` | Testar anslutning och AE-titel |
| `POST /v1/sends` | Skapar en sändning och svarar med ett id. Startar inte |
| `POST /v1/sends/{id}/files` | Lägger till högst 5 000 filer åt gången: `[rot, sökväg, storlek, tid, klinik]`. Med löpnummer, så att en omsändning inte ger dubbletter |
| `POST /v1/sends/{id}/start` | Startar när användaren godkänt i bryggans fönster |
| `GET /v1/jobs/{id}?since=` | Förlopp och nya loggrader. Håller svaret i upp till 20 sekunder om inget hänt |
| `POST /v1/jobs/{id}/pause`, `/resume`, `/stop` | Styr jobbet |

Förloppet hämtas med vanliga anrop i stället för WebSocket. WebSocket lyder inte under CORS och har haft egna undantag från reglerna för lokala nätverk.

Kontroll av sökvägar i bryggan: absoluta sökvägar, `..`, `:` , enhetsnamn och länkar vägras. Den färdiga sökvägen jämförs med roten efter att länkar har följts.

## När sidan stängs

En sändning **fortsätter i bryggan** när fliken stängs. När sidan öppnas igen visar den var jobbet är. Bryggan stänger sig själv efter 30 minuter utan jobb och utan anslutning.

## Versioner

- Sidan skickar den version den vill ha. Bryggan svarar med de versioner den kan.
- Nya fält får läggas till inom samma version. Okända fält ignoreras. Något som ändrar betydelse kräver ny version och ny adress (`/v2/`).
- Är bryggan för gammal säger sidan det och erbjuder den nya. Bryggan uppdaterar sig aldrig själv.

## Att avgöra innan den byggs

1. Egen domän eller egen GitHub-organisation.
2. Signering av den nedladdade filen, så att Windows inte varnar.

## Där bryggan kopplas in i sidan

Sidorna Send och Verify är färdiga och testade med en låtsasbrygga (`tests/run.mjs`). De är avstängda så länge variabeln `bridge` i `app.js` är tom. Den riktiga bryggan ska ge ett objekt med:

| Funktion | Gör |
|---|---|
| `bridge.test(set)` | Svarar med `[{ ok, text }]`, en rad per server |
| `bridge.send(set, [{ to, size, open() }], each, signal)` | Skickar. `each(nummer, fel)` anropas för varje bild, med tomt fel **bara** när PACS har bekräftat den |
| `bridge.compare(set, [{ uid, to }], each, signal)` | Frågar PACS. `each(nummer, antal bilder)` för varje studie |
| `bridge.pause(on)` | Frivillig |

`set` är `{ ae, nodes: [{ host, port, share, ps, gb }], tls, share, conn, timeout, retries }`. `to` är AE-titeln som ska ta emot. `signal` avbryter.

`open()` ger filen som den ska skickas, alltså kopian om bilden har rättats. Enligt grundtanken ovan ska bryggan läsa filerna själv. Då byts `open()` mot rot-id och sökväg när bryggan byggs.
