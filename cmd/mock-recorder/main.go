// Local integration-test recorder. It is not included in plugin archives.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/coder/websocket"
	"net"
	"net/http"
	"os"
	"sync"
	"time"
)

func main() {
	listener, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		panic(e)
	}
	var mu sync.Mutex
	clients := map[*websocket.Conn]bool{}
	available := true
	ctx := context.Background()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/ws", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		ready := available
		mu.Unlock()
		if !ready {
			http.Error(w, "fixture recorder unavailable", 503)
			return
		}
		c, e := websocket.Accept(w, r, nil)
		if e != nil {
			return
		}
		defer c.CloseNow()
		for _, m := range []string{`{"type":"config","config":{"systems":[{"shortName":"city","type":"dmr"}],"server":{"bind":"127.0.0.1"},"plugins":{"secret":"do-not-leak"}}}`, `{"type":"state","phase":"running"}`, `{"type":"unitAlias","system":"city","unit":42,"alias":"Rescue 42"}`, `{"type":"hello","version":"v0.6.0"}`} {
			if c.Write(ctx, websocket.MessageText, []byte(m)) != nil {
				return
			}
		}
		for {
			_, b, e := c.Read(ctx)
			if e != nil {
				break
			}
			var m struct {
				Type   string   `json:"type"`
				Topics []string `json:"topics"`
			}
			json.Unmarshal(b, &m)
			if m.Type == "subscribe" {
				mu.Lock()
				clients[c] = len(m.Topics) == 1 && m.Topics[0] == "unit"
				mu.Unlock()
			}
		}
		mu.Lock()
		delete(clients, c)
		mu.Unlock()
	})
	mux.HandleFunc("/test/position", func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			Lat       float64 `json:"lat"`
			Lon       float64 `json:"lon"`
			Unit      uint32  `json:"unit"`
			Talkgroup *uint32 `json:"talkgroup"`
		}
		if json.NewDecoder(r.Body).Decode(&p) != nil {
			http.Error(w, "bad fixture", 400)
			return
		}
		if p.Unit == 0 {
			p.Unit = 42
		}
		text := fmt.Sprintf("Unit %d at %.5f, %.5f", p.Unit, p.Lat, p.Lon)
		tg := uint32(20)
		if p.Talkgroup != nil {
			tg = *p.Talkgroup
		}
		if tg > 0 {
			text += fmt.Sprintf(" (TG %d)", tg)
		}
		m, _ := json.Marshal(map[string]any{"type": "log", "lines": []any{map[string]any{"kind": "position", "system": "city", "time": float64(time.Now().UnixMilli()) / 1000, "text": text}}})
		mu.Lock()
		defer mu.Unlock()
		for c, structured := range clients {
			payload := m
			if structured {
				var group any
				if tg > 0 {
					group = tg
				}
				payload, _ = json.Marshal(map[string]any{"type": "unitEvent", "event": map[string]any{"system": 0, "system_id": 1, "short_name": "city", "kind": "position", "lat": p.Lat, "lon": p.Lon, "unit": p.Unit, "talkgroup": group, "time": float64(time.Now().UnixMilli()) / 1000, "tag": ""}})
			}
			if c.Write(ctx, websocket.MessageText, payload) != nil {
				delete(clients, c)
			}
		}
		json.NewEncoder(w).Encode(map[string]int{"subscribers": len(clients)})
	})

	mux.HandleFunc("/test/event", func(w http.ResponseWriter, r *http.Request) {
		var m map[string]any
		if json.NewDecoder(r.Body).Decode(&m) != nil {
			http.Error(w, "bad fixture", 400)
			return
		}
		switch m["type"] {
		case "unitAlias", "unitNames", "unitNameEdited", "units", "state":
		default:
			http.Error(w, "bad fixture type", 400)
			return
		}
		b, _ := json.Marshal(m)
		mu.Lock()
		defer mu.Unlock()
		for c := range clients {
			c.Write(ctx, websocket.MessageText, b)
		}
		json.NewEncoder(w).Encode(map[string]bool{"ok": true})
	})
	mux.HandleFunc("/test/availability", func(w http.ResponseWriter, r *http.Request) {
		var m struct {
			Available bool `json:"available"`
		}
		if json.NewDecoder(r.Body).Decode(&m) != nil {
			http.Error(w, "bad fixture", 400)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		available = m.Available
		if !available {
			for c := range clients {
				c.CloseNow()
				delete(clients, c)
			}
		}
		json.NewEncoder(w).Encode(map[string]bool{"available": available})
	})
	mux.HandleFunc("/test/status", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		ready := 0
		for _, structured := range clients {
			if structured {
				ready++
			}
		}
		json.NewEncoder(w).Encode(map[string]int{"subscribers": ready})
	})
	fmt.Fprintln(os.Stdout, "http://"+listener.Addr().String())
	http.Serve(listener, mux)
}
