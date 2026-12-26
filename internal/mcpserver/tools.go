// Package mcpserver is the stdio MCP server each agent starts (Run) and the
// daemon side that answers its three tools (Handlers).
package mcpserver

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/KarvinNanda/relaydeck/internal/auth"
	"github.com/KarvinNanda/relaydeck/internal/notify"
)

const (
	maxBody = 128 << 10 // 16 KiB body, worst case 6x JSON escaping = 96 KiB
	// readBudget is the raw envelope bytes per read_messages answer. Worst case
	// every byte is a control character that JSON escapes to 6 bytes: 128 KiB * 6
	// = 768 KiB, plus overhead and one oversized first message, still under the
	// client's maxRespSize (1 MiB). HTML escaping is off, so < > & stay 1 byte.
	readBudget  = 128 << 10
	maxRespSize = 1 << 20 // the client refuses answers above this
)

type notifyArgs struct {
	Target  string `json:"target"`
	Message string `json:"message"`
}

// Handlers serves POST /agent/tools/{name}. The caller must be wrapped by
// auth.Guard.Agent: the identity comes only from the request context, never
// from the body. whoami maps the agent id to its workspace and folder name.
func Handlers(r *notify.Router, status func(ws, folder string) string,
	whoami func(agentID string) (ws, folder string, ok bool)) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /agent/tools/{name}", func(w http.ResponseWriter, req *http.Request) {
		id, ok := auth.AgentID(req.Context())
		if !ok {
			writeErr(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		ws, folder, ok := whoami(id)
		if !ok {
			writeErr(w, http.StatusForbidden, "unknown agent")
			return
		}
		req.Body = http.MaxBytesReader(w, req.Body, maxBody)
		var text string
		var err error
		switch name := req.PathValue("name"); name {
		case "list_folders":
			text = listFolders(r, status, ws, folder)
		case "notify":
			var a notifyArgs
			if derr := json.NewDecoder(req.Body).Decode(&a); derr != nil {
				var mbe *http.MaxBytesError
				if errors.As(derr, &mbe) {
					writeErr(w, http.StatusBadRequest, "request body over 128 KiB")
					return
				}
				writeErr(w, http.StatusBadRequest, "invalid request body")
				return
			}
			text, err = sendNotify(r, ws, folder, a)
		case "read_messages":
			text = readMessages(r, ws, folder, id)
		default:
			writeErr(w, http.StatusNotFound, fmt.Sprintf("unknown tool %q", name))
			return
		}
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"text": text})
	})
	return mux
}

func listFolders(r *notify.Router, status func(ws, folder string) string, ws, self string) string {
	var lines []string
	for _, t := range r.Targets(ws) {
		l := fmt.Sprintf("%s (%s)", t.Address, status(t.WS, t.Folder))
		switch {
		case t.WS != ws && t.Ask:
			l += " (another workspace, the user approves each message)"
		case t.WS != ws:
			l += " (another workspace)"
		case t.Folder == self:
			l += " (you)"
		}
		lines = append(lines, l)
	}
	return strings.Join(lines, "\n")
}

func sendNotify(r *notify.Router, ws, from string, a notifyArgs) (string, error) {
	m, err := r.Send(ws, from, a.Target, a.Message)
	if err != nil {
		return "", err
	}
	if m.State == notify.StateAwaitingApproval {
		why := "it goes to another workspace"
		if m.Hop >= notify.HopLimit {
			why = "hop limit reached"
		}
		return fmt.Sprintf("Message %s for %q is held: %s, waiting for the user to approve.", m.ID, a.Target, why), nil
	}
	return fmt.Sprintf("Message %s queued for %q (hop %d).", m.ID, a.Target, m.Hop), nil
}

func readMessages(r *notify.Router, ws, agent, agentID string) string {
	msgs, remaining := r.ReadAs(ws, agent, agentID, readBudget)
	if len(msgs) == 0 {
		return "No messages."
	}
	parts := make([]string, len(msgs))
	for i, m := range msgs {
		parts[i] = notify.Envelope(m)
	}
	out := strings.Join(parts, "\n\n")
	if remaining > 0 {
		out += fmt.Sprintf("\n\n[relaydeck] %d more messages waiting. Call read_messages again.", remaining)
	}
	return out
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
}
