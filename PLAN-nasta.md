# Nästa plan för webbversionen

2026-12-29. **Steg 1 och 2 är byggda i 0.4, steg 3 i 0.5 och steg 4–7 i 0.9.** Kvar är bryggan. Webb 0.2.3 jämfördes med den senaste koden i PowerShell-versionen.

**Mål:** så lik PowerShell-fönstret som är vettigt, men enklare. Det som inte fungerar i en webbläsare syns inte.

Storlek: S = liten, M = medel, L = stor.

## Så ska det kännas

**Ingen startguide.** Första sidan har en knapp:

> **Where are the DICOM files?**
> Drop a folder here, or choose it. Subfolders are included.
> [Choose folder...]
> Your files stay on this computer. The originals are never changed.

- Skanningen startar direkt.
- Valet mellan Read-only och Hybrid försvinner. Originalen ändras aldrig på webben, så valet stänger bara av funktioner.
- Arbetsmappen frågas det efter först när något ska sparas.
- Efter skanningen visar sidan **nästa steg** med en knapp, till exempel "2 clinic names look like others [Match names]".

**Menyn:** Overview, Clinics, Change tags, Finish | Files: Problem files, Repair files, Unpack archives, View and edit tags, Sort into folders, Convert to images | Export, Log, Settings

- **Overview** ersätter Scan och liknar Overview i PowerShell.
- **Finish** ersätter Send och Verify tills bryggan finns. Convert to images visas när den är byggd.

| Klick, från första besöket | Idag | Efter |
|---|---|---|
| Se vad som finns och vad som är trasigt | 6 | 2, eller 1 om mappen dras in |
| Ordna kliniknamn och spara kopior | 11 | 5 |
| Sortera i mappar | 8 | 3 |
| Exportera en lista | 7 | 3 |

"Idag" är räknat i den riktiga sidan. "Efter" räknades på förslaget, inte på den byggda sidan. Webbläsarens egna frågor tillkommer.

## Steg 1: Rätta det som kan bli fel (klart, 0.4)

| Fel idag | Rättning | |
|---|---|---|
| "Accept suggestions" godtar allt med ett klick, även olika orter (Solberg och Solberga). "Sandvik" föreslås till "Nordvik". | Samma regler som PowerShell: bara säkra namn är ikryssade, varje förslag har en orsak, och "inte samma klinik" blir ihågkommet. Går också fortare med många namn. | M |
| Ändras kliniken efter att kopiorna sparats får kopiorna inte det nya namnet. | Kopian görs alltid om från originalet med alla rättningar. | M |
| Ingen varning när två patienter får samma patient-ID. | Varning som måste godkännas, i Change tags och View and edit tags. | M |
| Sort tar med bilder som väntar på en rättning och säger det först efteråt. | De hoppas över och antalet visas före start. | S |
| Sort hoppar över bilder med samma ID men olika innehåll utan att säga det. | De tas med, precis som i PowerShell. | S |
| Två patienter kan hamna i samma mapp (ID "A/1" och "A:1"). | Mappnamnen skiljs åt som i PowerShell. | S |
| Inställningsfilen: PACS från PowerShell kommer in tomt, och ändringar på webben försvinner på vägen tillbaka. | Nya filformatet läses och skrivs. Det som webben inte känner till bevaras. | S |
| Bild med komprimerat innehåll men fel filhuvud visas som Ready. Detsamma gäller bilder märkta INCOMPLETE IMAGE. | Visas som Damaged respektive hålls kvar. | S |
| Fil som börjar med "DICM" räknas som "Not DICOM". Hela packade filer med extra nollor i slutet räknas som trasiga. | Samma svar som PowerShell. | S |
| Lista från CSV: rubrikraden blir en ändring, och dubbla rader skrivs över tyst. | Rubriken hoppas över, dubbletter stoppas. | S |
| En krasch i en del av skanningen förstör allt. En fil som hänger stoppar jobbet. | Fortsätt med resten och märk filen. | M |
| Gränsen för zip kontrolleras först när allt arbete är gjort. | Kontrolleras före start. | S |

Testerna byts till den nya PowerShell-motorn, och de nya filtyperna läggs till.

## Steg 2: Enklare start och flöde (klart, 0.4)

- Ta bort startguiden och åtkomstvalet. (M)
- Overview med nästa steg, brickorna och mappen. Mappen byts bara här. (M)
- Göm Send, Verify och PACS-inställningarna. Koden är kvar till bryggan. (S)
- **Finish** (M): en knapp gör **en komplett mapp** med rättade kopior där de finns och original i övrigt. Idag innehåller Copies bara de ändrade filerna, så den som skickar den mappen missar resten. Här finns också rapporten, och en inställningsfil för den som fortsätter i PowerShell med ett stort arkiv.
- Testkörningen går av sig själv när man kommer till Change tags, med Stop. Dubbla frågor före Save och Sort tas bort. (M)
- Ångra under Clinics, och antal i menyn där något behöver göras. (S)
- Settings blir kort: Quick/Full, "Leave room for others", Import, Export, Forget everything. (S)
- Dra in en mapp ska fungera även i Firefox och Safari. (M)

## Steg 3: Minns till nästa gång (klart, 0.5)

- "Open again" för senaste mappen, plus inställningar och kliniknamn. Sparas i webbläsaren. (M)
- Skanningen och rättningarna sparas som en fil **i arbetsmappen**, aldrig i webbläsaren, eftersom de innehåller patientuppgifter. (L)
- Loggen och en lista med gamla och nya värden sparas bredvid kopiorna. (S)

## Steg 4: Sortering och listor (klart, 0.9)

- Sort: vilken tagg som helst som mapp, färdiga sätt att välja på och ett exempelträd från egna filer. (M)
- Kryssrutor och sökning i långa fillistor. (M)
- Samma ID med olika innehåll: jämför sida vid sida, välj en, alla eller ingen. (M)
- Change tags: klistra in en lista från Excel, "bara när …" och kopiera från en annan tagg. (M)
- Sökning efter patienter och datum på Overview. (M)
- Export: bara en klinik, och Studies som förval. (S)

## Steg 5: Reparera och packa upp på riktigt (klart, 0.9)

- Repair files: otillåtna tecken, gamla datum, saknade ID och skräp efter bilden. En lista med kryss. De lagade kopiorna används sedan överallt. (L)
- Unpack visar först vad som finns i arkiven och kryssar bara i dem med bilder. Idag packas även .docx upp. (M)
- Avhuggna bilder och skadade filhuvuden tas sist. (L)

## Steg 6: Anonymisera (klart, 0.9)

En kryssruta, "Anonymise the copies", med samma regler som PowerShell. Tas hel med alla tester eller inte alls, eftersom en halv version är osäker. (L)

Webben tar bort mer än PowerShell i fyra ovanliga fall, där namn annars kunde bli kvar: texter i filer utan typer, de första taggarna när de har fel typ eller finns två gånger, namn i 0009,1001, och filer med väldigt många namn. Samma rättning behövs i PowerShell-versionen. Nyckelfilen för att hitta patienterna igen finns inte på webben.

## Steg 7: Bilder (klart, 0.9)

- Visa bilden bredvid taggarna och vid samma ID. (L tillsammans med nästa)
- Convert to images: JPG eller PNG.
- Filmer till MP4. Edge klarade det i ett prov, utan extra program. (M)
- JPEG 2000 fungerar också. Taggar på bilden eller i en lista bredvid finns bara i PowerShell.

## Sedan: bryggan

Send, Verify och Troubleshoot PACS, enligt [BRIDGE.md](BRIDGE.md).

## Tas inte med

| Vad | Varför |
|---|---|
| Clone a PACS, Several computers, SQL Server | Kräver nätverk eller servrar som en webbsida inte når |
| Delete files fast, flytta filer, skriva över original | Webben ska aldrig röra originalen |
| Installation, uppdatering, administratör, PowerShell 7 | Finns inget att installera |
| Inställningar från delad mapp eller webbadress | Sidan får inte kontakta något, med flit |
| Regler för hur lika namn ska vara, sparade sorteringsprofiler, egna mappar per resultat | Fler val än nytta |

## Inte kontrollerat

- Webbläsarens riktiga frågor om mappar, och om tillståndet finns kvar vid nästa besök.
- Firefox och Safari.
- Hastighet med riktigt många filer i webbläsaren. I ett prov utan webbläsare tog listan för 1 miljon filer 182 MB minne.
