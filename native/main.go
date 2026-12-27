package main

/*
#include <jni.h>
static int size(JNIEnv *env, jbyteArray a) { return (*env)->GetArrayLength(env,a); }
static void copyIn(JNIEnv *env, jbyteArray a, int n, void *p) {
    (*env)->GetByteArrayRegion(env,a,0,n,p);
}
static jbyteArray copyOut(JNIEnv *env, void *p, int n) {
    jbyteArray a=(*env)->NewByteArray(env,n);
    if(a && n) (*env)->SetByteArrayRegion(env,a,0,n,p);
    return a;
}
*/
import "C"

import (
	"runtime/cgo"
	"unsafe"

	"github.com/flynn/noise"
)

type session struct {
	reply         []byte
	receive, send *noise.CipherState
}

func input(env *C.JNIEnv, a C.jbyteArray) []byte {
	n := C.size(env, a)
	data := make([]byte, n)
	C.copyIn(env, a, n, unsafe.Pointer(unsafe.SliceData(data)))
	return data
}

//export Java_dev_bleproxy_Noise_open
func Java_dev_bleproxy_Noise_open(env *C.JNIEnv, _ C.jclass, key, hello C.jbyteArray) C.jlong {
	psk := input(env, key)
	defer clear(psk)
	if len(psk) != 32 || C.size(env, hello) != 48 {
		return 0
	}
	hs, err := noise.NewHandshakeState(noise.Config{
		CipherSuite: noise.NewCipherSuite(noise.DH25519, noise.CipherChaChaPoly, noise.HashSHA256),
		Pattern:     noise.HandshakeNN, Prologue: []byte("NoiseAPIInit\x00\x00"), PresharedKey: psk,
	})
	if err != nil {
		return 0
	}
	if _, _, _, err = hs.ReadMessage(nil, input(env, hello)); err != nil {
		return 0
	}
	reply, rx, tx, err := hs.WriteMessage([]byte{0}, nil)
	if err != nil || rx == nil || tx == nil {
		return 0
	}
	return C.jlong(cgo.NewHandle(&session{reply, rx, tx}))
}

//export Java_dev_bleproxy_Noise_process
func Java_dev_bleproxy_Noise_process(env *C.JNIEnv, _ C.jclass, id C.jlong, op C.jint, data C.jbyteArray) C.jbyteArray {
	s := cgo.Handle(id).Value().(*session)
	out := s.reply
	var err error
	switch op {
	case 1:
		out, err = s.receive.Decrypt(nil, nil, input(env, data))
	case 2:
		out, err = s.send.Encrypt(nil, nil, input(env, data))
	}
	if err != nil {
		return 0
	}
	return C.copyOut(env, unsafe.Pointer(unsafe.SliceData(out)), C.int(len(out)))
}

//export Java_dev_bleproxy_Noise_release
func Java_dev_bleproxy_Noise_release(env *C.JNIEnv, _ C.jclass, id C.jlong) {
	cgo.Handle(id).Delete()
}

func main() {}
