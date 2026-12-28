# Plan: DICOM Migrator på webben

## Kort

Webbversionen är till för att **titta, rätta och sortera** på en dator där inget får installeras. Den ska se ut och fungera som fönstret i PowerShell-versionen: samma meny, namn, texter och ordning. Allt sker i webbläsaren.

Den **ersätter inte** PowerShell-versionen. Stora flyttar (miljontals filer) och all sändning till PACS hör hemma där.

## Vad som går var

| Funktion | Webbläsaren | Kräver bryggan | Bara PowerShell |
|---|---|---|---|
| Skanna en mapp, snabb och fullständig kontroll | Ja | | |
| Läsa bara nya och ändrade filer vid en ny skanning | Ja, så länge fliken är öppen | | |
| Laga filhuvud, lägga till .dcm, packa upp arkiv (i kopior) | Ja, Chrome och Edge | | |
| Kliniknamn, förslag på namn som hör ihop | Ja | | |
| Visa och ändra taggar i kopior | Ja, Chrome och Edge | | |
| Sortera till en annan mapp (kopiera) | Ja, Chrome och Edge | | |
| Listor till Excel, CSV och JSON | Ja | | |
| Samma inställningsfil som PowerShell-versionen | Ja | | |
| Fortsätta en skanning efter att fliken stängts | Nej | Ja | |
| Skicka till PACS, testa anslutning, verifiera | Nej | Ja | |
| Ledigt utrymme på disken | Nej | Ja | |
| Skriva över original (Full access) | Nej, med flit | | Ja |
| Flytta och radera filer | Nej, med flit | | Ja |
| Flera servrar, hastighetsgränser, långa sändningar över natten | Nej | | Ja |

En webbläsare kan inte prata med ett PACS. DICOM går över rå TCP, och det finns inget sätt för en webbsida att öppna en sådan anslutning.

## Vad webbläsaren inte klarar

**Behörighet till mappar**
- Användaren måste välja mappen själv i webbläsarens fönster. En sökväg går inte att skriva eller klistra in.
- Sidan får aldrig veta hela sökvägen, bara mappens namn. Listor innehåller därför sökvägar inifrån den valda mappen.
- Webbläsaren vägrar vissa mappar, till exempel systemdisken, Windows och programmens datamappar (AppData).
- Tillståndet gäller tills fliken stängs. Därefter väljs mappen på nytt.
- Sidan kan se att en mapp ligger inuti en annan, men inte att en ansluten enhet och en nätverkssökväg leder till samma plats. Därför skrivs allt i en **ny** mapp som sidan skapar, och ingen fil som fanns innan skrivs över.

**Minne och hastighet**
- Varje fil öppnas genom webbläsarens egna säkerhetslager, vilket kostar tid. Mätningen i README gjordes på en hårt belastad dator och avgör inte hur stor skillnaden mot PowerShell-motorn är. Den ska göras om på en ledig dator.
- Allt om filerna ligger i flikens minne. En lista med 1 miljon filer ryms, men 5–10 miljoner är inte rimligt.
- Reservlösningen i Firefox och Safari läser in hela fillistan innan något kan visas. Räkna med högst omkring 100 000 filer.

**Flikar som stängs eller somnar**
- Stängs eller laddas fliken om försvinner resultatet. Sidan varnar när ett jobb pågår eller när en skanning finns.
- En flik i bakgrunden får mindre kraft. Arbetet ligger i Web Workers, som bromsas mindre, men webbläsaren kan ändå pausa eller kasta fliken när minnet tar slut.
- Datorn kan somna. Sidan ber om att skärmen hålls vaken medan ett jobb pågår, men det gäller bara när fliken syns.

**Skriva filer**
- Webbläsaren skriver först till en tillfällig fil och byter sedan namn. Det är säkert men långsamt.
- Nya filer kan märkas som hämtade från internet, och webbläsarens skydd mot skadliga filer (Safe Browsing, SmartScreen) kan kontrollera dem. Sidan styr inte över det. I en känslig miljö bör IT avgöra hur det ska vara inställt.

**Skillnader mellan webbläsare**

| | Chrome och Edge | Firefox | Safari |
|---|---|---|---|
| Välja mapp och läsa | Ja | Ja, reservlösning | Ja, reservlösning |
| Spara kopior i en mapp | Ja | Nej. En zip-fil i stället | Nej. En zip-fil i stället |
| Sortera till en mapp | Ja | Nej. En zip-fil i stället | Nej. En zip-fil i stället |
| Fungerar offline | Ja | Ja | Ja |
| Prova | Edge testas automatiskt | Inte provat än | Inte provat än |

## Säkerhet

- En strikt Content-Security-Policy stänger alla vanliga vägar ut: `connect-src 'none'`, inga formulär, inga externa skript, bilder eller typsnitt.
- Workern skapas ur sidans egen kod som en blob. Då **ärver den sidans regler**. En worker som laddas som en egen fil gör inte det på GitHub Pages, eftersom egna HTTP-huvuden inte går att sätta där.
- CSP kan inte stoppa att en sida *navigerar* till en annan adress. Därför finns ingen länk ut och ingen sådan kod, och ett test kontrollerar det.
- `frame-ancestors` fungerar inte i en `<meta>`-tagg. Sidan vägrar därför att starta inuti en annan sida.
- Skyddet gäller så länge koden på GitHub är den rätta. Den som kommer åt repot kan byta ut sidan. Tvåstegsinloggning och skyddad huvudgren behövs.
- **Alla sidor under samma `namn.github.io` räknas som samma webbplats** och delar lagring och tillstånd. En egen domän eller en egen GitHub-organisation behövs.
- Inget ur filerna sparas i webbläsaren. Bara tema och vald åtkomst sparas.

## Regler som följer motorn

DICOM-tolken i `engine.js` är en översättning av `Head`, `Tags`, `Editor` och `SortJob` i PowerShell-versionen. Testerna kör båda på samma filer och jämför varje tagg, feltext och ändrad fil. Taggtabellen jämförs direkt med källkoden, så att de inte glider isär.

En medveten skillnad: webbläsare kan bara *skriva* text i UTF-8 och i teckenuppsättningar med en byte per tecken. Å, ä och ö i en fil med japansk, koreansk eller kinesisk teckenuppsättning ger ett tydligt fel i stället för en ändring.

## Ordning

1. **Nu:** alla sidor utan brygga. Send och Compare finns med men är avstängda och säger varför.
2. **När PowerShell-motorn är färdig:** bryggan enligt [BRIDGE.md](BRIDGE.md). Sändning, verifiering och stora arkiv.
3. **Senare, om det behövs:** anonymisering.

Den som ändå ska ladda ner och starta en brygga kan lika gärna starta PowerShell-versionen. Bryggan är till för den som hellre arbetar i webbläsaren. Beslutat 2026-12-28: den byggs, men först när PowerShell-motorn är färdig.
