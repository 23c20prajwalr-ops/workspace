# HAWCC

### Hands-on AI-powered Workspace for Coding & Collaboration
 
#

# TATTVIQ

Live machine dashboard with an ESP32 hardware link. Pages: Dashboard, Graph , Calender , Settings.

#Quick start
1. Install Node 18 or newer(no `npm install` needed).
2. In this folder run: `node server.js`
3. Open https://localhost:3000

You will see demo data first. When real hardware sends readings , each machine switches to live automatically.

##Try it without hardware
Open a second terminal and run `node fake-hardware.js`
Stop it , and after about 15 seconds the machines go offline and an event is saved in the calendar.

##Connect the ESP32
1. Open `esp32.tattviq_node/tattviq_node.ino` in the IDE.
2. Install the libraries: Adafruit BME280 and Adafruit Unified SEnsor.
3. Set your Wifi name , Wifi password , server address and machine id (`m1` to `m4`).
4. Use your PC's IP in the server address. The server prints it when it starts.
5. Keep the PC and the ESP32 on the same Wifi.No sensors yet? Set `SIMULATE_SENSORS` TO `1` TO TEXT HE wIFI AND SERVER FIRST.

Hardware sends htis to `api/ingest` : 
```json
{"machine" : "m1" , "humitdity" : 55 , "temp" : 31.2 , "pressure" : 1008 , "length" : 88}
```

##Files 
|File | Job |
|---|---|
|`index.html`, `graph.html` , `calendar.html` , `settings.html` | The four pages |
| `style.css` , `app.js` | Look and behaviour |
| `server.js` | Recieves hardware data , stores events and settings | 
| `fake-hardware.js | Pretends ESP32 for testing |
| `esp32/tattviq_node/tattviq_node.ino` | ESP32 firmware |

All the website files must sit in the same folder as `server.js` . 

##If something is wrong
| Problem | Fix |
|---|---|
| A page says "Could not read file" | That HTML file is missing or missplaced . It must be exactly `calendar.html` |
| A page is blank | Press F12 , open Console , and read teh red error. Check `data-page1 in that HTML file. |
| `node server.js prionts nothing | `server.js` is empty or the wrong file . Re-copy it. |
| Chip sas SERVER OFFLINE | Start the server and opne the page through `http://localhost:3000` . |
| Changes do not show | Hard-refrest with Ctrl+Shift+R. |

## Where data is saved
- `data/events.json` : calendar events
- `data/settings.json` : limits and machine names
- `data/history.json` : recent readings
