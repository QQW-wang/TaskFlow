package local.taskflow.qq;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.*;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;

final class Bridge {
    static final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("taskflow", Context.MODE_PRIVATE);
    }

    // TLS is limited to the one paired private address, certificate and device credential.
    static JSONObject request(String code, String route, JSONObject body) throws Exception {
        String[] fields = code.split("\\|",-1);
        if (fields.length != 4 || !fields[0].equals("tf1") ||
            !fields[1].matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}") ||
            !InetAddress.getByName(fields[1]).isSiteLocalAddress() ||
            !fields[2].matches("[0-9a-f]{64}") || !fields[3].matches("[a-zA-Z0-9_-]{43}"))
            throw new IOException("invalid pairing");
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] chain,String auth) throws CertificateException{
                throw new CertificateException();
            }
            public void checkServerTrusted(X509Certificate[] chain,String auth) throws CertificateException{
                if(chain==null || chain.length==0) throw new CertificateException();
                chain[0].checkValidity();
                try {
                    byte[] hash = MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                    StringBuilder pin = new StringBuilder();
                    for(byte b: hash) pin.append(String.format(Locale.ROOT,"%02x",b & 255));
                    if(!fields[2].equals(pin.toString())) throw new CertificateException("pin mismatch");
                } catch (NoSuchAlgorithmException e){throw new CertificateException(e);}
            }
        }},null);
        URL url = new URL("https://"+fields[1]+":8766/api/v1/qq/"+route);
        HttpsURLConnection con = (HttpsURLConnection) url.openConnection(Proxy.NO_PROXY);
        try {
            con.setSSLSocketFactory(ssl.getSocketFactory());
            con.setInstanceFollowRedirects(false);
            con.setConnectTimeout(4500);
            con.setReadTimeout(5000);
            con.setRequestMethod("POST");
            con.setRequestProperty("X-TaskFlow-Device",fields[3]);
            con.setRequestProperty("Content-Type","application/json; charset=utf-8");
            con.setDoOutput(true);
            try(OutputStream out = con.getOutputStream()){
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status=con.getResponseCode();
            if(status==401)throw new SecurityException();
            if(status==403||status==422)return new JSONObject().put("result","skipped");
            if(status!=200)throw new IOException();
            try(BufferedReader in = new BufferedReader(new InputStreamReader(con.getInputStream(),StandardCharsets.UTF_8))){
                return new JSONObject(in.readLine());
            }
        } finally {con.disconnect();}
    }

    static boolean allowed(JSONArray names,String title){
        for(int i=0;i<names.length();i++) if(title.equals(names.optString(i)))return true;
        return false;
    }
}
