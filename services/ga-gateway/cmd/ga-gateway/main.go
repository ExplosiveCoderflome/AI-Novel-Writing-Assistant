package main

import "fmt"

// Stage 0 scaffold for the multi-channel external gateway.
// Telegram RFC 822 envelopes and Command/Observation isolation land in Stage 2.
// Email adapters compile save_draft() only; send() is intentionally omitted.
func main() {
	fmt.Println("ga-gateway v0.1.0 (Stage 0 scaffold)")
}
