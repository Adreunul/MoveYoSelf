# MoveYoSelf

Aplicatie web cu card-uri care iti aduc aminte de obiceiurile pe care vrei sa le formezi, ce ruleaza pe PC-ul tau Windows.

## Setup (pe PC-ul care va fi server)
1. Double-click `MoveYoSelf.exe`.
2. Daca apare avertisment SmartScreen (the file is not signed): dai **More info** si **Run anyway**.
3. Daca apare popup-ul de la Windows Firewall, da allow **private networks**. Daca nu faci asta, telefoanele nu se vor putea conecta. Conexiunea PC-ului la reteaua locala trebuie sa fie si ea setata pe **Private** (Settings > Network & Internet > your connection's properties). Daca e pe public, degeaba ai dat mai devreme pe private networks.
4. O pagina de browser se va deschide pe link-ul <http://localhost:4747>. Daca nu se face automat, copiaza link-ul anterior intr-o pagina noua de browser. Poti face un bookmark la acest link.

De acum inainte, server-ul porneste automat odata cu PC-ul. Daca dai iar double-click pe exe, doar o sa fii redirectionat catre pagina de browser a aplicatiei.
Daca vrei sa-l opresti, o faci din Task Manager din tab-ul Processes si cauti "MoveYoSelf" si opresti procesul.

De pe alte device-uri, te poti conecta la server folosind unul din link-urile din partea de jos a paginii.
De preferat, ar fi primul cu numele PC-ului, nu cel cu IP-ul, deoarece IP-ul se mai poate schimba.

## Pe telefon sau alt PC

Conecteaza-te la aceeasi retea ca cea pe care este conectat PC-ul ce ruleaza server-ul si introdu link-ul mentionat in pasul anterior.


## (Optional) Notificari pe telefon (ntfy)

Ca sa poti primi notificari cand ai pagina inchisa si cand esti plecat de acasa.

1. Instaleaza aplicatia gratuita **ntfy** (Google Play si App Store). N-ai nevoie de cont pe ea.
2. Pe telefon, deschide din browser pagina MoveYoSelf, apasa pe **Notificari pe telefon** din partea de sus a paginii si apoi **Activeaza pe acest telefon**. Telefonul va primi un nume aleatoriu. Orice alt utilizator al aplicatiei care cunoaste acest nume va putea vedea mesajele.
3. Apasa pe nume ca sa il copiezi. In aplicatia ntfy, apasa pe **+** si da paste la ce ai copiat (server: `ntfy.sh`).
4. Apasa pe **Trimite test**. Telefonul in mod normal trebuie sa primeasca notificare.

Fiecare telefon face acest proces doar o data. **Dezactiveaza** pe un telefon va opri primirea de notificari doar pe acel telefon. Daca vei apasa apoi pe **Activeaza**, vei folosi acelasi nume ntfy si nu trebuie sa mai faci nimic in aplicatia ntfy. De pe PC-ul care ruleaza server-ul, poti dezactiva notificarile per nume ntfy, sau pentru toate odata. Daca vei da unsubscribe din aplicatia ntfy, aplicatia locala nu va face o actiune in acest sens si va incerca in continuare sa trimita notificari catre acel nume. Nu este grav, dar ca bune practici am sterge din lista numele neutilizate.

PC-ul server este cel care trimite notificarile efectiv, ntfy fiind un intermediar. PC-ul trebuie sa fie pornit si sa aiba server-ul running ca sa faca acest proces.


## Mai multi utilizatori per retea

- Prima data cand un device deschide pagina, te va intreba numele. Browser-ul va retine acest nume si nu vei mai fi intrebat.
- Fiecare persoana isi va vedea propriile carduri si va primi notificari legate strict de activitatile lor.
- Daca vei pune acelasi nume pe 2 device-uri, vei vedea aceleasi carduri. Nu conteaza daca adaugi diacritice sau litere mari/mici in nume (ex: "Mama" = "mamă").
- Nu exista parola, daca cineva conectat la retea va accesa link-ul si va introduce acelasi nume ca un alt utilizator, acesta va vedea card-urile.
- Butonul **Schimba** de langa numele tau te va "deloga" de pe acel device si vei fi intrebat din nou de nume.

## Tips&Tricks

- Poti edita cardurile cu butonul creion. Daca schimbi frecventa unei activitati, noul timp se va calcula de la ultima declansare a activitatii, nu de la momentul edit-ului.
- Poti schimba ordinea de afisare a card-urilor, si aceasta ordine va persista pe toate device-urile pe care esti conectat cu acel cont.
- Daca PC-ul server nu este pornit, reminderele care ar fi fost declansate in acest timp nu sunt numarate ca skip.
- Cand se ajunge la timpul pentru a face o activitate, card-ul respectiv se aprinde si ramane aprins pana este apasat butonul **Hell Yeah**. Daca acesta ramane aprins si se ajunge din nou la timpul de indeplinire al activitatii, card-ul va afisa cate skip-uri ai adunat. Butonul **Hell Nah** va scadea numarul de skip-uri fara a incrementa in statistici numarul de realizari al activitatii in ziua respectiva.
- Moduri de tip Do Not Disturb pot impiedica notificarile din a functiona pe device-ul respectiv.
- Toate datele de la toate device-urile sunt tinute in PC-ul server in `%LOCALAPPDATA%\MoveYoSelf\data.json`. Daca se doreste mutarea server-ului pe un alt PC si se doreste pastrarea datelor, acestea pot fi transferate catre noul PC, iar datele nu se vor pierde in urma mutarii.

## Stop & uninstall

Apasa Win+R si scrie acolo:

```
"%LOCALAPPDATA%\MoveYoSelf\MoveYoSelf.exe" --uninstall
```
si da Enter.

Asa server-ul se opreste si este dezinstalat. Datele vor ramane in `%LOCALAPPDATA%\MoveYoSelf`; se poate sterge si acest folder cu totul, astfel toate datele adunate despre activitati sunt sterse si nu raman nicaieri altundeva.
